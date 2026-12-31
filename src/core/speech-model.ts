// The model for speech recognition on this Mac. It is not part of the app: the person loads it in the settings, from one fixed version whose checksums stand here, and can delete it there. Knows neither Electron nor macOS.
import { createHash, type Hash } from "node:crypto";
import { closeSync, createReadStream, mkdirSync, openSync, renameSync, rmSync, statSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";

export type Part = { path: string; size: number; sha256: string };
/** One local model the app knows. `program`: the recogniser that can run it. `words`: whether it takes the person's list. `about`: where it comes from. */
export type SpeechModel = { id: string; folder: string; program: string; words: boolean; name: string; license: string; about: string; from: string; files: Part[] };

/** NVIDIA's Parakeet TDT 0.6B v3, turned into Core ML by FluidInference. */
export const PARAKEET: SpeechModel = { id: "parakeet-v3", folder: "parakeet-tdt-0.6b-v3", program: "hangardive-parakeet", words: true, about: "https://huggingface.co/FluidInference/parakeet-tdt-0.6b-v3-coreml", name: "Parakeet TDT 0.6B v3 (NVIDIA, Core ML by FluidInference)", license: "CC BY 4.0",
  from: "https://huggingface.co/FluidInference/parakeet-tdt-0.6b-v3-coreml/resolve/7dd20fe6b1797d35f5e3307e8b1732d9a178edfe/", files: [
  { path: "Decoder.mlmodelc/analytics/coremldata.bin", size: 243, sha256: "4238c4e81ecd0dc94bd7dfbb60f7e2cc824107c1ffe0387b8607b72833dba350" },
  { path: "Decoder.mlmodelc/coremldata.bin", size: 554, sha256: "18647af085d87bd8f3121c8a9b4d4564c1ede038dab63d295b4e745cf2d7fb99" },
  { path: "Decoder.mlmodelc/metadata.json", size: 3427, sha256: "a39e93cd8371b8ded92635c7804fcd0590f0d1dd9415c6d19a0484be073077d9" },
  { path: "Decoder.mlmodelc/model.mil", size: 13110, sha256: "ef2a0a281695398a62fde86ac269c68f73d5b578d7ed3b31f2ba91a2d1ea1f35" },
  { path: "Decoder.mlmodelc/weights/weight.bin", size: 23604992, sha256: "48adf0f0d47c406c8253d4f7fef967436a39da14f5a65e66d5a4b407be355d41" },
  { path: "Encoder.mlmodelc/analytics/coremldata.bin", size: 243, sha256: "42e638870d73f26b332918a3496ce36793fbb413a81cbd3d16ba01328637a105" },
  { path: "Encoder.mlmodelc/coremldata.bin", size: 485, sha256: "d48034a167a82e88fc3df64f60af963ab3983538271175b8319e7d5720a0fb86" },
  { path: "Encoder.mlmodelc/metadata.json", size: 2921, sha256: "da24da9cca943fb29d7fa8e376d57fca7cb3aa08ca51b956b0b0e56813f087e9" },
  { path: "Encoder.mlmodelc/model.mil", size: 959769, sha256: "ed7b19156ca29fa7dfd6891deb9fda4b0e8893f68597c985d135736546a43808" },
  { path: "Encoder.mlmodelc/weights/weight.bin", size: 445187200, sha256: "e2020f323703477a5b21d7c2d282c403e371afb5962e79877e3033e73ba6f421" },
  { path: "JointDecisionv3.mlmodelc/analytics/coremldata.bin", size: 243, sha256: "26def4bf73dd56d29dee21c8ef97cb8969e62f6120ed1adc91e46828e2737b6c" },
  { path: "JointDecisionv3.mlmodelc/coremldata.bin", size: 521, sha256: "f5fc08b741400f0088492c9e839418b1e18522f19cba28d361dd030c5f398342" },
  { path: "JointDecisionv3.mlmodelc/metadata.json", size: 3453, sha256: "d9307211b9a37e0f0ac260c7660b1571a3de25841035cfdf9b58fd40425f890f" },
  { path: "JointDecisionv3.mlmodelc/model.mil", size: 11775, sha256: "be60732943389a047175111a83f8839f3eb39d4803adafa828a0871b2f39818d" },
  { path: "JointDecisionv3.mlmodelc/weights/weight.bin", size: 12642764, sha256: "4e0e63d840032f7f07ddb1d64446051166281e5491bf22da8a945c41f6eedb3e" },
  { path: "Preprocessor.mlmodelc/analytics/coremldata.bin", size: 243, sha256: "c9beeb989c8d66f8be11df59bc6df277ec76cee404f6865b46243835ef562f6d" },
  { path: "Preprocessor.mlmodelc/coremldata.bin", size: 486, sha256: "dbde3f2300842c1fd51ef3ff948a0bcffe65ffd2dca10707f2509f32c1d65b1d" },
  { path: "Preprocessor.mlmodelc/metadata.json", size: 2841, sha256: "2a98699e22d279dd37fa1d238aeb1c6db1df0d6fad687775324157689d8f3acf" },
  { path: "Preprocessor.mlmodelc/model.mil", size: 28181, sha256: "4b8518a956450fec57f06c2a21bdffc26973f7f1fa6842fb38fe917f896b6b93" },
  { path: "Preprocessor.mlmodelc/weights/weight.bin", size: 491072, sha256: "129b76e3aeafa8afa3ea76d995b964b145fe83700d579f6ff42c4c38fa0968ea" },
  { path: "parakeet_vocab.json", size: 151122, sha256: "7ec60e05f1b24480736ec0eed40900f4626bce1fa9a60fd700ec7e2a59198735" },
] };
/** The short list the person can choose from. Another one, such as Whisper, is one more entry here and its recogniser. */
export const LOCAL_MODELS = [PARAKEET];
export const sizeOf = (m: SpeechModel) => m.files.reduce((n, f) => n + f.size, 0);

const fits = (f: Part, h: Hash) => h.digest("hex") === f.sha256;
const sized = (path: string, size: number) => { try { return statSync(path).size === size; } catch { return false; } };
async function whole(path: string, f: Part) { if (!sized(path, f.size)) return false; const h = createHash("sha256"); for await (const d of createReadStream(path)) h.update(d); return fits(f, h); }

export type Get = (url: string, signal: AbortSignal) => Promise<Response>;
/** The model in `dir`. It is loaded into a folder beside its own and moved there when every file has been checked. What a load that was cut short has finished is kept for the next one. */
export class SpeechStore {
  private now: AbortController | null = null;
  private dir: string; readonly model: SpeechModel; private get: Get;
  done = 0; problem = "";
  constructor(dir: string, model: SpeechModel, get: Get) { this.dir = dir; this.model = model; this.get = get; }
  get folder() { return join(this.dir, this.model.folder); }
  get loading() { return !!this.now; }
  get installed() { return this.model.files.every((f) => sized(join(this.folder, f.path), f.size)); }
  async load(tell: (done: number) => void = () => {}): Promise<void> {
    if (this.now || this.installed) return;
    const end = this.now = new AbortController(), part = `${this.folder}.part`; this.done = 0; this.problem = "";
    try {
      for (const f of this.model.files) {
        const to = join(part, f.path), before = this.done; end.signal.throwIfAborted();
        if (!await whole(to, f)) await this.file(f, to, end, () => tell(this.done));
        this.done = before + f.size; tell(this.done);
      }
      rmSync(this.folder, { recursive: true, force: true }); renameSync(part, this.folder);
    } catch (e) {
      if (end.signal.aborted && end.signal.reason !== "stalled") return;
      this.problem = end.signal.reason === "stalled" ? "The download stopped. Try again." : `The model could not be loaded: ${(e as Error).message}`;
      throw new Error(this.problem);
    } finally { this.now = null; }
  }
  private async file(f: Part, to: string, end: AbortController, tell: () => void) {
    mkdirSync(dirname(to), { recursive: true });
    // Without a limit for the whole file, which may take long, but not without a sign of life.
    const idle = setTimeout(() => end.abort("stalled"), 60000), before = this.done, h = createHash("sha256"); let out: number | undefined, got = 0;
    try {
      const r = await this.get(this.model.from + f.path, end.signal);
      if (!r.ok || !r.body) throw new Error(`the server answered ${r.status}`);
      out = openSync(to, "w");
      for await (const d of r.body as any as AsyncIterable<Uint8Array>) {
        idle.refresh(); end.signal.throwIfAborted(); got += d.length; if (got > f.size) break;
        h.update(d); writeSync(out, d); this.done = before + got; tell();
      }
      if (got !== f.size || !fits(f, h)) throw new Error("the download does not match the version HangarDive knows. Nothing was installed.");
    } catch (e) { rmSync(to, { force: true }); throw e; }
    finally { clearTimeout(idle); if (out !== undefined) closeSync(out); }
  }
  cancel() { this.now?.abort(); }
  remove() { this.cancel(); for (const d of [this.folder, `${this.folder}.part`]) rmSync(d, { recursive: true, force: true }); this.done = 0; this.problem = ""; }
}
