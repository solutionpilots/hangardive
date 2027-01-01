// The sentences macOS shows when it asks for a permission in the app's name. Info.plist has the English, and
// scripts/make-app.sh puts this German beside it.
import "./de.js";

export const PERMISSIONS = { NSMicrophoneUsageDescription: "plist.microphone", NSLocalNetworkUsageDescription: "plist.localNetwork" };
export const infoPlist = () => Object.entries(PERMISSIONS).map(([name, key]) => `${name} = ${JSON.stringify(HD_DE[key])};\n`).join("");
