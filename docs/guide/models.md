# Models

<picture><source media="(prefers-color-scheme: dark)" srcset="../images/settings-models-dark.png"><img src="../images/settings-models.png" alt="The settings for models and providers"></picture>

Open **Settings**, enter the API key of a provider and save. **Test** tries it first, without saving anything. The list of models loads by itself, and a click on the number shows it. Ollama needs no key and appears as soon as it runs.

Before a job the app says who gets what the agent sees. Of an address on your Mac it only knows the address: a gateway there can pass everything on to a provider. Ollama does so with its cloud models, such as `gemma4:cloud`. The app recognises them by Ollama’s list or their name, marks them, and says that they are in Ollama’s cloud.

HangarDive fills in Claude Haiku 5.5 as the agent and Jev as the checker if one of your providers offers them. Otherwise you choose both.

- The **agent** reads the page and plans. It should be a capable, fast model.
- **Checked by** judges the steps, except scrolling and filling in a saved login, which you approve yourself. Choose a different family, because two models of one family tend to make the same mistakes. The app warns you if they are the same.

## Models on this Mac

Under **Settings, Models**, **Set Up** beside **Local models** is meant to suggest a pair of models that runs in [Ollama](https://ollama.com), without a key and without an account. HangarDive only suggests a pair that did every one of the [fixed jobs](../development/testing.md#whole-jobs) right in our tests. **No pair is suggested yet: the button says so and does nothing else.** You can load models with Ollama yourself and choose them above.

Once there is a tested pair, the button does the rest:

- It looks at the memory and the free space of your Mac and at what Ollama already has.
- If Ollama does not run, **Get Ollama** opens its download page. HangarDive goes on by itself when Ollama answers.
- It shows both models, the size of the download and the memory they take while a job runs. Nothing is loaded before **Download and Use**. If something changes in Ollama meanwhile, you see the new offer first.
- Jobs that are still waiting with the models you had chosen have to be sent again once the two new ones are set.
- Ollama downloads the models from its own servers, with progress in the app. **Stop** ends it, and so does quitting HangarDive. A download that gets no further for five minutes ends by itself. Ollama goes on from there next time.
- Both are set as **Agent** and **Checked by** only if they are exactly the tested versions and run on your Mac. Until then your settings stay as they are. If you choose other models during the download, your choice stays. Workspaces with models of their own keep them.
- Ollama always loads the newest version of a name. If that is no longer the tested one, HangarDive notices only after the download, does not set it and says so. A version of the same name that you had before is replaced by then.
- HangarDive never deletes a model.

## Your own address

**Add Provider** takes any server that speaks one of these styles, for example a gateway of your organization. Enter address and key and click **Test**: HangarDive tries the styles below, with and without `/v1`, and fills in what works. This takes a few very small requests, which your provider may charge for. If the server sends no list of models, enter the name of one.

You can also choose the style yourself. The address is the part before the ending, and HangarDive removes the ending if you paste it along:

| API style | HangarDive asks |
|---|---|
| Anthropic Messages | address + `/v1/messages` |
| OpenAI Responses | address + `/responses` |
| OpenAI Chat Completions | address + `/chat/completions` |
| System One (decision models) | address + `/systemone` |

Decision models such as Jev need the style **System One** and can only check, not act. OpenRouter and Ollama say by themselves which of their models are of this kind. The saved key stays while you change the style or the path, and is removed when the address points to another server.

## Speech

For [speaking a job](jobs.md#speak-instead-of-typing) you choose under **Settings, Voice** how speech becomes text. It is off until you do.

| Choice | Where your recording goes | What you need | List of words |
|---|---|---|---|
| Apple's recognition | stays on your Mac | macOS 26. macOS loads the language from Apple once, and HangarDive asks before | cannot use it |
| A model on this Mac | stays on your Mac | one download | used |
| A provider | to that provider | one you have set up, such as OpenAI or OpenRouter, with its key | used by most models |

**A model on this Mac:** the one model so far is Parakeet TDT 0.6B v3 by NVIDIA ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), in the [Core ML form by FluidInference](https://huggingface.co/FluidInference/parakeet-tdt-0.6b-v3-coreml). It knows 25 European languages, among them German and English, and notices by itself which one you speak. It is not part of the app: **Download** fetches 483 MB from Hugging Face, one fixed version, and HangarDive checks every file against its checksum. **Delete** removes it. After the download macOS prepares the model once, which takes some seconds; it can do so again after an update.

**A provider:** choose it, then one of its models for speech. These models are listed only there and never act or check. A provider needs the style **OpenAI Responses** or **OpenAI Chat Completions** and the usual way to send a recording, `/audio/transcriptions`.

**Words often heard wrong:** names, companies and special words, separated by commas. They are given to the recognition, and nothing is replaced in your text. It helps, but does not promise the right spelling. The list is kept on this Mac. If you choose a provider, the list is sent to it with each recording. Under the list HangarDive says when your choice cannot use it.

## What works

Tried so far, all in small tests of our own:

| Agent | Checked by | Result |
|---|---|---|
| Claude Haiku 5.5 | Jev 1.16 through OpenRouter | a short look-up in about 15 seconds |
| Claude Sonnet 5.6 | the same | faster than Haiku on longer jobs, about 14 instead of 20 seconds for reading six pages, at a much higher price |
| Gemma 4 31B with Ollama | the same | works, about two minutes for the same job |
| Qwen3-VL 4B with Ollama | Jev 1.16 through OpenRouter | too weak: it did not finish the job |

As a checker, [Jev](https://openrouter.ai/typesafe/jev-1.16) judged best and fastest: it is a decision model, made to choose between given answers. Local models below about 20 GB were not reliable as checkers.

You pay your provider for what the models use. HangarDive itself costs nothing and sends nothing to us.
