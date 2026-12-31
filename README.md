# Idea boards

An app for your own Windows PC with mind maps, tables and notes. Notes have help for writing stories in English: synonyms, grammar and rewriting in a style.

## What you need

- Windows with Microsoft Edge
- [Node.js](https://nodejs.org) 24.2 or newer
- [Ollama](https://ollama.com), only for the writing help in notes

## Install

1. Download this repository, or clone it.
2. Open a terminal in its folder and run:

   ```
   npm install
   ```

3. For the writing help, install Ollama and download its two models (about 13 GB together):

   ```
   ollama pull gemma4:e4b-it-qat
   ollama pull gemma4:12b-it-qat
   ```

   The first finds synonyms. The second rewrites text and does the deeper grammar check. They were tested on a graphics card with 8 GB of memory.

## Run

Double-click `start.cmd`, or run `npm start` in the folder. The app opens in its own window. Close the black window to stop it.

To run it without the black window, make a shortcut with the app's folder in "Start in" and this as the target:

```
conhost.exe --headless "C:\Program Files\nodejs\node.exe" server.js --open --hidden
```

It then keeps running until you sign out of Windows. Messages go to `data\log.txt`.

Press **?** in the app to see how everything works.

## Your data

Everything you make is saved in the `data` folder. It is not part of this repository, so back it up yourself.

| Feature | Where your text goes |
|---|---|
| Maps, tables, notes | Stays on your PC |
| Synonyms, grammar, rewriting | Stays on your PC |
| Translate | Google Gemini or MyMemory, online |
| Find reading | Online search services |

Translate uses Gemini only if the separate `finnish-speaking` project, with its key, is in the folder next to this one. Otherwise it uses MyMemory, which needs no key.

## If something does not work

- **"Ollama is not running":** open Ollama from the Start menu.
- **"The writing model is not installed":** run the `ollama pull` command shown in the message.
- **The first answer is slow:** the model has to load. This can take from 15 seconds to more than a minute.
- **Port 4322 is taken:** set another one first, for example `set PORT=4400` and then `npm start` in the same Command Prompt.

## Tests

```
npm test
```

## Credits

- Synonyms: [Open English WordNet](https://en-word.net) 2026, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), shortened for this app. It builds on Princeton WordNet. See `words/LICENSE.txt`.
- Grammar: [Harper](https://writewithharper.com).
- Style samples: *Crime and Punishment*, translated by Constance Garnett, and *Swann's Way*, translated by C. K. Scott Moncrieff, from Project Gutenberg.
