// Every dialog of the app and of macOS that the app opens goes through here, so that whoever listens is told first.
let first = () => {};
export const onPrompt = (f: () => void) => { first = f; };
/** Called right before a dialog opens. */
export const prompting = () => first();
/** The app's own dialogs: Electron has one object for all of them. */
export function guardDialogs(dialog: object) {
  const boxes = dialog as Record<string, (...a: unknown[]) => unknown>;
  for (const name of ["showMessageBox", "showMessageBoxSync", "showOpenDialog", "showSaveDialog"]) {
    const real = boxes[name]?.bind(dialog); if (!real) continue;
    boxes[name] = (...a) => { prompting(); return real(...a); };
  }
}
