// Makes a key for signing Shiro's updates, on the owner's own computer. See docs/04 - Platforms & Operations/Update Signing.md.
//
//   node scripts/update-key.mjs new <folder> [--name everyday]    a new key file in <folder>, and its public half printed
//   node scripts/update-key.mjs show <key file>                   the public half of a key file, printed again
//
// <folder> must be outside every repository. The key file is protected by a passphrase typed here (never shown, never
// stored). The printed public half is the only thing that goes into the app (electron/src/main/updateKeys.js).
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { askHidden, newKey, openKey, PASSPHRASE_MIN, Refused, refuseInsideRepository, refuseOnBuildServer, run } from './update-signing-lib.mjs'

const USAGE = 'usage:\n  node scripts/update-key.mjs new <folder> [--name everyday]\n  node scripts/update-key.mjs show <key file>'

function putIntoTheApp (publicText) {
  return [
    'Its public half (this is not a secret):',
    '',
    `    ${publicText}`,
    '',
    'To make the app accept updates signed with this key, put this line between the brackets of',
    'electron/src/main/updateKeys.js and commit it:',
    '',
    `    '${publicText}',`
  ].join('\n')
}

await run(async () => {
  const [command, target, ...rest] = process.argv.slice(2)
  if (command === 'show' && target && !rest.length) {
    const { publicText } = openKey(target, await askHidden('Passphrase of this key: '))
    console.log(putIntoTheApp(publicText))
    return
  }
  if (command !== 'new' || !target) throw new Refused(USAGE)
  let name = 'everyday'
  if (rest.length) {
    if (rest.length !== 2 || rest[0] !== '--name' || !/^[a-z0-9-]{1,30}$/.test(rest[1])) throw new Refused(USAGE + '\n(a name is small letters, digits and dashes)')
    name = rest[1]
  }
  refuseOnBuildServer()
  const folder = path.resolve(target)
  const caution = refuseInsideRepository(folder, 'That folder')
  const file = path.join(folder, `shiro-update-key-${name}.pem`)
  if (existsSync(file)) throw new Refused(`${file} already exists. A key is never overwritten: choose another --name or another folder.`)

  const passphrase = await askHidden(`A passphrase for the new key (at least ${PASSPHRASE_MIN} characters; nothing you type is shown): `)
  if (passphrase.length < PASSPHRASE_MIN) throw new Refused(`The passphrase must have at least ${PASSPHRASE_MIN} characters. No key was made.`)
  if (await askHidden('The same passphrase once more: ') !== passphrase) throw new Refused('The two passphrases differ. No key was made.')

  const { pem, publicText } = newKey(passphrase)
  mkdirSync(folder, { recursive: true })
  writeFileSync(file, pem, { mode: 0o600, flag: 'wx' })
  // Read it back the way a release will: a key that cannot be opened now would be found out only at the first release.
  if (openKey(file, passphrase).publicText !== publicText) throw new Error('the key file does not read back')

  console.log([
    '',
    `Made: ${file}`,
    '',
    'This file and its passphrase are the private key. Whoever has both can sign an update every installed Shiro accepts.',
    'Lose either one and this key can never sign again. Keep a copy of the file somewhere that is not this computer,',
    'and never put it in a repository, a chat or a build server.',
    ...(caution ? [caution] : []),
    '',
    putIntoTheApp(publicText)
  ].join('\n'))
})
