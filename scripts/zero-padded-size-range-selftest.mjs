import assert from 'node:assert/strict'
import {toRankCandidate} from '../common/modules/seasonal/grab/rankCandidates.js'
import {bytesPerEpisode,sizeBand} from '../common/modules/seasonal/grab/variety.js'
import { explicitEpisodeFromTitle, episodesFromFileName, wantedEpisodeFileIndexes } from '../common/modules/anime/episodeFromName.js'
const target={format:'TV',latestAired:1,duration:25}
const rank=(title,options={})=>toRankCandidate({title,size:100931731456,...options.item},{episode_number:'0001'}, {target,...options})
assert.equal(rank('[Group] Show - 0001 ~ 0123 [720p]').episodesCovered,123)
assert.equal(rank('[Group] Show - 1 ~ 123 [720p]').episodesCovered,123)
assert.equal(rank('Show - 0000 ~ 0025 [720p]').episodesCovered,25)
assert.equal(rank('Show - 0012 – 0024 (BD)').episodesCovered,13)
for(const title of ['Show - 0123 ~ 0001 [720p]','Show - 0001 ~ 0001 [720p]','Show - 0000 ~ 0000'])assert.equal(rank(title).episodesCovered,1)
for(const title of ['Show - 2001 ~ 2023 [720p]','Show - 0002001 ~ 0002023 [720p]','Show - 1920x1080','Show - 0001 ~ 0123px','Show - 0001 ~ 0123ABC.mkv','Show - 0001 ~ 0123 - subtitle','Show [0001ABCD ~ 0123ABCD]'])assert.equal(rank(title).episodesCovered,1,title)
const candidate=rank('[Group] Show - 0001 ~ 0123 [720p]')
assert.equal(bytesPerEpisode(candidate),100931731456/123)
assert.equal(sizeBand(bytesPerEpisode(candidate),25),'standard')
assert.equal(bytesPerEpisode(rank('Show - 0001 ~ 0123',{item:{sizeIsPerFile:true}})),100931731456)
assert.equal(rank('Film - 0001 ~ 0123',{target:{format:'MOVIE',duration:100}}).episodesCovered,1)
// A range the title labels as episodes is measured even with an en dash and no trailing
// bracket (`Ep1 – Ep40` was banded as one 5 GiB episode); a resolution never counts.
const labelledTarget={format:'ONA',latestAired:40,episodes:40,duration:7}
const labelled=title=>toRankCandidate({title,size:'5 GiB'},{episode_number:'1'},{target:labelledTarget}).episodesCovered
assert.equal(labelled('Tales of Demons and Gods Season 1 Ep1 – Ep40 Eng Sub 1080p'),40)
assert.equal(labelled('Show Episodes 01-12 [BD]'),12)
assert.equal(labelled('Show EP01~EP26'),26)
assert.equal(labelled('Show Ep.01-02.mkv'),2)
for(const title of ['Show - Ep 05 - 720p','Show Ep 05-1080p','Show Ep 1-480p','Show Ep 01 - 12.5','Show Ep1-Ep1','Step 1-3 (Keep)'])assert.equal(labelled(title),1,title)
// A bare closing number must end at a boundary: a single episode's numeric subtitle is not a range.
const longTarget={format:'TV',latestAired:300,episodes:300,duration:24}
const span=title=>toRankCandidate({title,size:'1.4 GiB'},{episode_number:'1'},{target:longTarget}).episodesCovered
for(const title of ['[SubsPlease] Show - Episode 7 - 100 Years Later [1080p]','Ep 06 - 12 Angry Men','Episode 12 - 13 Sentinels','EP 03 - 4K Remaster','Ep 1 - 2nd Season'])assert.equal(span(title),1,title)
for(const [title,count] of [['Show (Episode 1 ~ 6) [1080p]',6],['Show Episodes 1-104 (Dual Audio)',104],['Show Episode 1~22 & OVA',22],['Show Episodes 31-40 BD',10],
  ['Show {Ep. 01-28} (US)',28],['Show - Episodes 11-12 [English Dub]',2],['Show Episodes 1-50',50],['Show [Complete Episodes 1 - 203]',203],['Show_Ep01-Ep13',13]])assert.equal(span(title),count,title)
const files = [
  '[Group] Detective Conan - 0001 [720p].mkv',
  '[Group] Detective Conan - 0002 [720p].mkv',
  '[Group] Detective Conan S02E0001 [720p].mkv',
  '[Group] Detective Conan - 2021 [720p].mkv',
  '[Group] Detective Conan - 0000 [720p].mkv',
  '[Group] Detective Conan - 0001 NCOP.mkv'
]
assert.deepEqual(explicitEpisodeFromTitle(files[0]), { episode: 1 })
assert.deepEqual(explicitEpisodeFromTitle('Show S01E0001.mkv'), { season: 1, episode: 1 })
assert.deepEqual(explicitEpisodeFromTitle('Show EP0001.mkv'), { episode: 1 })
assert.deepEqual(explicitEpisodeFromTitle('Show - 0001v2 [720p].mkv'), { episode: 1 })
assert.deepEqual(episodesFromFileName(files[0]), [1])
assert.deepEqual(episodesFromFileName(files[1]), [2])
assert.deepEqual(wantedEpisodeFileIndexes(files, [1], { seasonHint: 1 }), [0])
for (const title of [files[3], files[4], 'Show - 1000 [720p].mkv', 'Show - 1080p.mkv']) {
  assert.equal(explicitEpisodeFromTitle(title), null, title)
}
assert.deepEqual(episodesFromFileName('Show 0001.mkv'), [])
console.log('Zero-padded size and file selection passed: range measurement, anchored episode selection, wrong-episode/season/year and extras controls')
