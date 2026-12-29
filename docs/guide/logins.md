# Logins

<picture><source media="(prefers-color-scheme: dark)" srcset="../images/settings-logins-dark.png"><img src="../images/settings-logins.png" alt="The settings for logins"></picture>

In **Settings, Logins** you choose which logins the agent may use, and on which websites.

- **1Password:** install the [command line tool](https://www.1password.dev/cli/get-started) and turn on *Integrate with 1Password CLI* in the 1Password app, under Settings, Developer. Then press **Add from 1Password…**. 1Password asks for permission itself. HangarDive stores the name, the websites and where to find the entry in 1Password, but no password. To note which parts the entry has (user name, password, one-time code), it reads the entry once while you add it and forgets the contents right away. After that it reads the login at the moment you approve its use.
- **1Password without its app:** a [service account](https://www.1password.dev/service-accounts) token, best with read access to one vault made for this. It is stored encrypted.
- **Apple Keychain:** press **New in Keychain…** and enter the login. It is stored in your Keychain as an entry of HangarDive. macOS does not let apps read the logins of the Passwords app, so those have to be entered once.

In a job, the agent asks to sign in. You see the login and the site, and confirm with Touch ID or your password. That approval covers one sign-in: user name, password and one-time code go in once each, within three minutes, and the sign-in form is sent. The agent knows which parts a login has, for logins added with an earlier version after their first use. If the site offers several ways to verify, it is told to pick the one-time code when the login has one. Passkeys and push messages it cannot answer: 1Password does not hand passkeys to other programs, so without a one-time code you take over for that step. Some websites use fields without a form: there each field is asked for on its own. Anything after that asks as usual. Fields that are not clearly part of a sign-in, forms that also ask for other things, new passwords, PINs and codes that release a payment are left to you: take over for those.

A login can also be **Released** on the same page, with Touch ID: where everything is allowed in the browser, the agent then signs in with it without you, still only on its websites. Everywhere else it asks as before. A released login from the Keychain is kept a second time, encrypted like an API key, until you take the release back. With 1Password only the permission is kept, so 1Password has to be unlocked or a service account set up. If it does not open, the job asks you and waits. There is no release for machines, because a picture cannot prove which program or website asks.

If a site signs in under another address, for example `login.example.com`, that address has to be in the list too. HangarDive never fills a login into a page or form that is not listed.
