# Signing Shiru's updates

Shiru on Windows and Linux downloads its own updates from the GitHub release page. Without a check of our own, whoever can
change a file on that page (a stolen GitHub login, a leaked token) can hand every installed Shiru a program of their choice.

So each installer gets a small **note** beside it, signed with a key that exists only on your computer. The app carries the
public half of that key and installs an update only when its note is right. A wrong or missing note: the download is
deleted and the viewer reads "This update could not be checked and was not installed."

The check is **off** until a public half is in the app (`electron/src/main/updateKeys.js` is empty today). Until then
updates work the way they always have.

## Once: make the keys

Pick a folder that is **not inside any project folder** (for example `D:\Keys\shiru`). Then, in the Shiru folder:

```
node scripts/update-key.mjs new D:\Keys\shiru
```

It asks for a passphrase twice (at least 8 characters; nothing you type is shown) and writes
`shiru-update-key-everyday.pem` into that folder. It then prints one line to paste between the brackets of
`electron/src/main/updateKeys.js`. Paste it, commit, and the next version built from that commit checks its updates.

A spare key, in case the first one is lost:

```
node scripts/update-key.mjs new E:\somewhere-else --name spare
```

Paste its line into the same file, under the first. Keep the spare's file away from this computer (a USB stick in a
drawer).

## Every release: sign before you press Publish

1. Start the release build on GitHub as usual. It makes a **draft** release and fills it with the installers.
2. When the build has finished, in the Shiru folder:

   ```
   node scripts/sign-release.mjs 6.5.0 --key D:\Keys\shiru\shiru-update-key-everyday.pem
   ```

   (your version number in place of 6.5.0). It asks for the passphrase, downloads the draft's files with your own GitHub
   login, writes a note for each, uploads the notes into the draft and lists what it signed.
3. Press **Publish** on GitHub.

Notes first, Publish second. If you publish without notes, every Shiru that checks will refuse that update until the notes
are there; run the command again with `--published` added and each Shiru takes the update the next time it is started.

It needs the `gh` program (GitHub's command line tool), signed in once with `gh auth login`.

## What you must never lose, and never share

- **The key file and its passphrase.** Together they are the key. Anyone who has both can sign an update that every
  installed Shiru accepts. Never put the file in a project folder, a chat, an email or a build server. The two commands
  refuse to run on a build server and refuse a key inside a project folder.
- **If you lose a key or forget its passphrase**, that key can never sign again. With a spare whose line is already in the
  app you carry on with the spare. With no spare, no installed Shiru can ever take an update again: everybody has to
  download the next version by hand. That is why there are two.
- **If a key may have been copied by someone**, make a new one, put its line into `updateKeys.js` in place of the old one,
  and sign that release with the key that is still safe.

## Good to know

- The fork has not published a release yet (none listed on 2026-11-12), so the very first one can already carry notes.
- A Shiru installed before the check takes its first checking version the old way, unchecked. From that version on,
  **every** release needs its notes, for good.
- macOS and Flatpak do not install updates themselves: Shiru opens the release page there. The notes are published for
  those files too, but nothing checks them automatically.
- Windows still says "unknown publisher" when an installer is started by hand, and a first download from the release page
  is not checked by anything. Only a paid certificate changes that.
- You sign what the build server built. The note proves a file is the one you signed; it does not prove the build itself
  was clean.
- To see a key's line again: `node scripts/update-key.mjs show <key file>`.
- To try the signing without GitHub: `node scripts/sign-release.mjs 6.5.0 --key <key file> --dir <a folder with the files>`
  writes the notes beside the files and uploads nothing.
