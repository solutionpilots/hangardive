#!/bin/sh
# Build the ready desktop once. The seed and the network card are used only here.
set -eu
cd "$(dirname "$0")/.."
B=${HD_BIN:-.build/release}
W=${HD_WORK:-.work}
# One version and its sum, so that nobody can put another image in its place on the server. What is newer comes signed from Debian's package servers, see package_upgrade below.
# Debian keeps old versions. For another one take name and sum from https://cloud.debian.org/images/cloud/trixie/
V=20261217-2695; SUM=4e95f6b1aef793c79ebb51151c85fe7f2c110a064fed3ebc8a717288d9a56e0a19a792a53475dc2d93ebf1d7c0ba2fc9b19095fd229a04f24babb545eabb2207
N=debian-13-generic-arm64-$V
U=https://cloud.debian.org/images/cloud/trixie/$V
mkdir -p "$W"
[ "$(df -Pk "$W" | awk 'END {print $4}')" -ge 11718750 ] || {
    echo "The Linux desktop needs 12 GB of free space while it is built." >&2
    exit 1
}
D=$(mktemp -d "$W/tmp-desktop.XXXXXX")
# Who builds here, so that the app can remove the folder if this is killed.
echo "$$ $(env -u TZ LC_ALL=C /bin/ps -o lstart= -p $$)" > "$D/owner"
vm=
cleanup() {
    if [ -n "$vm" ]; then kill "$vm" 2>/dev/null || true; wait "$vm" 2>/dev/null || true; fi
    rm -rf "$D"
}
disk() {
    rm -f "$D/disk.raw" "$D/disk.raw.efi"
    tar -xJf "$D/$N.tar.xz" -C "$D"
    truncate -s 16G "$D/disk.raw"
}
# provision.sh ends its VM when it is ended itself.
install() {
    HD_BIN=$B scripts/provision.sh "$D" DESKTOP-READY "$W/desktop-failed.log" --disk "$D/disk.raw" --seed "$D/seed.iso" --memory-mb 4096 --seconds 5400 &
    vm=$!
    code=0; wait "$vm" || code=$?
    vm=
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP
download() {
    curl -fL --progress-bar --connect-timeout 20 --speed-limit 1000 --speed-time 60 -o "$D/$1" "$U/$1" || {
        echo "Could not download Debian. Check the Mac's internet connection and free space." >&2
        exit 1
    }
}
echo "Downloading Debian"
download "$N.tar.xz"
echo "Checking the download"
(cd "$D" && echo "$SUM  $N.tar.xz" | shasum -a 512 -c -)
echo "Preparing the disk"
disk
mkdir "$D/seed"
echo "instance-id: desktop-$(date +%s)" > "$D/seed/meta-data"
# Linux checks the owner's ID on a shared folder. READER is guest/controls.py, which tells the app the controls on the screen if the person wants that.
sed -e "s/HOST_UID/$(id -u)/" -e "s|READER|$(base64 -i guest/controls.py)|" > "$D/seed/user-data" <<'CLOUD'
#cloud-config
hostname: desktop
ssh_pwauth: false
disable_root: true
users:
  - {name: user, uid: HOST_UID, shell: /bin/bash, lock_passwd: true, sudo: 'ALL=(ALL) NOPASSWD:ALL'}
output: {all: '| tee -a /var/log/cloud-init-output.log > /dev/hvc0'}
bootcmd:
  - systemctl mask --now serial-getty@hvc0.service
apt: {conf: 'APT::Install-Recommends "false";'}
package_update: true
package_upgrade: true
packages: [xserver-xorg-core, xserver-xorg-input-libinput, x11-xserver-utils, xauth, lightdm, lightdm-gtk-greeter, xfce4, xfce4-terminal, dbus-x11, fonts-dejavu-core, mousepad, libreoffice-calc, libreoffice-writer, libreoffice-gtk3, sudo, firefox-esr, xarchiver, thunar-archive-plugin, zip, unzip, synaptic, spice-vdagent, curl, at-spi2-core]
write_files:
  - path: /etc/xdg/xfce4/xfconf/xfce-perchannel-xml/xfce4-desktop.xml
    content: |
      <channel name="xfce4-desktop" version="1.0">
        <property name="backdrop" type="empty">
          <property name="screen0" type="empty">
            <property name="monitorVirtual-1" type="empty">
              <property name="workspace0" type="empty">
                <property name="last-image" type="string" value="/usr/share/backgrounds/xfce/xfce-blue.jpg"/>
                <property name="image-style" type="int" value="5"/>
              </property>
            </property>
          </property>
        </property>
      </channel>
  - path: /etc/systemd/network/10-wired.network
    content: |
      [Match]
      Type=ether
      [Network]
      DHCP=yes
  - path: /etc/lightdm/lightdm.conf.d/90-desktop.conf
    content: |
      [Seat:*]
      autologin-user=user
      autologin-user-timeout=0
      user-session=xfce
  - path: /etc/xdg/autostart/screen.desktop
    content: |
      [Desktop Entry]
      Type=Application
      Name=Keep the screen on
      Exec=sh -c "xset s off -dpms"
  - {path: /usr/local/lib/hangardive/controls.py, permissions: '0755', encoding: b64, content: READER}
  - path: /etc/xdg/autostart/controls.desktop
    content: |
      [Desktop Entry]
      Type=Application
      Name=Tell HangarDive the controls on the screen
      Exec=/usr/local/lib/hangardive/controls.py
      NoDisplay=true
  - path: /etc/X11/Xsession.d/91hangardive-controls
    content: |
      # Only a machine that the app asks for its controls has a socket to the Mac (virtio device 19). Without it no program has to report anything.
      grep -qs 0x0013 /sys/bus/virtio/devices/*/device || export NO_AT_BRIDGE=1
  - path: /etc/systemd/system/shared-folder.service
    content: |
      [Unit]
      After=home-user-Shared.mount
      ConditionPathIsMountPoint=/home/user/Shared
      [Service]
      Type=oneshot
      User=user
      ExecStart=/usr/bin/ln -sfn /home/user/Shared /home/user/Desktop/Shared
      RemainAfterExit=yes
      ExecStop=/usr/bin/unlink /home/user/Desktop/Shared
      [Install]
      WantedBy=home-user-Shared.mount
runcmd:
  # cloud-init goes on after a failed package_upgrade. This upgrades what is left. Only if nothing is left then, also nothing that apt holds back, is there a mark, which the check at the end asks for.
  # It comes first, so that no upgrade undoes the changes below, and it may not remove a program that was just installed.
  - |
    apt-get update -qq --error-on=any &&
    DEBIAN_FRONTEND=noninteractive apt-get dist-upgrade -y -qq --no-remove -o Dpkg::Options::=--force-confold &&
    left=$(LC_ALL=C apt-get -s dist-upgrade) &&
    echo "$left" | grep -q '^0 upgraded, 0 newly installed, 0 to remove and 0 not upgraded' &&
    touch /run/upgraded
  - sed -i 's/name="autohide-behavior" type="uint" value="1"/name="autohide-behavior" type="uint" value="0"/' /etc/xdg/xfce4/panel/default.xml
  - sed -i 's|^Exec=.*|Exec=sudo -n /usr/sbin/synaptic|' /usr/share/applications/synaptic.desktop
  - install -d -o user -g user /home/user/Desktop
  - install -d -m 0555 /home/user/Shared
  - "echo 'hangardive /home/user/Shared virtiofs nofail,nosuid,nodev 0 0' >> /etc/fstab"
  - systemctl enable shared-folder.service
  - systemctl disable systemd-networkd-wait-online.service unattended-upgrades.service apt-daily.timer apt-daily-upgrade.timer ssh.service || true
  - systemctl set-default graphical.target
  - apt-get clean
  - touch /etc/cloud/cloud-init.disabled
  - |
    set -e
    test -e /run/upgraded
    dpkg -s lightdm xfce4 mousepad libreoffice-calc libreoffice-writer firefox-esr xarchiver synaptic sudo spice-vdagent at-spi2-core >/dev/null
    grep -q '^Exec=sudo' /usr/share/applications/synaptic.desktop
    sudo -u user sudo -n true
    python3 -c 'import ast; ast.parse(open("/usr/local/lib/hangardive/controls.py").read())'
    test -d /home/user/Desktop
    test -d /home/user/Shared
    grep -q '^hangardive /home/user/Shared virtiofs nofail' /etc/fstab
    systemctl is-enabled shared-folder.service
    grep -q '^DHCP=yes' /etc/systemd/network/10-wired.network
    echo DESKTOP-READY > /dev/hvc0
power_state: {mode: poweroff, condition: true}
CLOUD
hdiutil makehybrid -quiet -iso -joliet -default-volume-name cidata -o "$D/seed.iso" "$D/seed"
echo "Installing Xfce and applications"
install
# Once more by itself, with a fresh disk from the same download.
if [ "$code" = 75 ]; then
    echo "Preparing the disk again"
    rm -f "$W/desktop-failed.log"
    disk
    echo "Installing Xfce and applications again"
    install
fi
[ "$code" = 0 ] || exit "$code"
echo "Saving the desktop"
# Tells the app which version of this script and of the reader is in the desktop. Another one means: there is a newer desktop.
cat scripts/make-desktop.sh guest/controls.py | shasum -a 256 | cut -c1-64 > "$D/version"
rm -f "$W/desktop.version"
mv -f "$D/disk.raw.efi" "$W/desktop.raw.efi"
mv -f "$D/disk.raw" "$W/desktop.raw"
mv -f "$D/version" "$W/desktop.version"
rm -f "$W/desktop-failed.log"
echo "desktop ready"
