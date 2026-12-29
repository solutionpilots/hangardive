# Models

<picture><source media="(prefers-color-scheme: dark)" srcset="../images/settings-models-dark.png"><img src="../images/settings-models.png" alt="The settings for models and providers"></picture>

Open **Settings**, enter the API key of a provider and save. The list of models loads by itself. Ollama needs no key and appears as soon as it runs.

- The **agent** reads the page and plans. It should be a capable, fast model.
- **Checked by** judges the steps, except scrolling and filling in a saved login, which you approve yourself. Choose a different family, because two models of one family tend to make the same mistakes. The app warns you if they are the same.

Tried so far, all in small tests of our own:

| Agent | Checked by | Result |
|---|---|---|
| Claude Haiku 5.5 | Jev 1.16 through OpenRouter | a short look-up in about 15 seconds |
| Claude Sonnet 5.6 | the same | faster than Haiku on longer jobs, about 14 instead of 20 seconds for reading six pages, at a much higher price |
| Gemma 4 31B with Ollama | the same | works, about two minutes for the same job |
| Qwen3-VL 4B with Ollama | Jev 1.16 through OpenRouter | too weak: it did not finish the job |

As a checker, [Jev](https://openrouter.ai/typesafe/jev-1.16) judged best and fastest: it is a decision model, made to choose between given answers. Local models below about 20 GB were not reliable as checkers.

You pay your provider for what the models use. HangarDive itself costs nothing and sends nothing to us.
