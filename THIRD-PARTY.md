# Third-party software

HangarDive.app contains:

| Software | Licence |
|---|---|
| Electron, with Chromium and Node.js | MIT and others, see `LICENSE.electron.txt` and `LICENSES.chromium.html` in the app |
| `openai` (TypeScript library) | Apache 2.0 |
| `@anthropic-ai/sdk` | Apache 2.0 |
| [FluidAudio](https://github.com/FluidInference/FluidAudio) 0.18.8, built into `hangardive-parakeet` without its prebuilt text normaliser | Apache 2.0, see `FluidAudio` in the app for it and what it contains |
| [IronRDP](https://github.com/Devolutions/IronRDP), [sspi-rs](https://github.com/Devolutions/sspi-rs), [rustls](https://github.com/rustls/rustls) with [ring](https://github.com/briansmith/ring) and their dependencies, built into `hangardive-rdp` | MIT, Apache 2.0 and other permissive ones. The folder `IronRDP` in the app lists all of them with their licences |
| Their dependencies | see the licence files under `Contents/Resources/app/node_modules` in the app |

On its first start the app downloads Debian and Chromium from debian.org to build its virtual machine. They are not part of the app. Their licences are in `/usr/share/doc` inside the virtual machine.

The ready desktop uses Debian, Xfce, Mousepad, LibreOffice Calc and Writer, Firefox ESR, Xarchiver, Synaptic and the SPICE guest agent. Their licences are in the same folder inside the desktop.

For speech recognition on this Mac the person can load NVIDIA’s Parakeet TDT 0.6B v3 in the Core ML form by FluidInference from Hugging Face. It is not part of the app. Its licence is [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## OSMates

The desktop helper adapts the window capture and input code from OSMates.

```
MIT License

Copyright (c) 2026 TablePro

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## standardwebhooks

A dependency of `openai` that comes without its licence file:

```
The MIT License

Copyright (c) 2023 Svix (https://www.svix.com)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```
