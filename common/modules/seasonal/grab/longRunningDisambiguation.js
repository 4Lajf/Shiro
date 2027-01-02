/**
 * Long-running single-AniList-entry anime disambiguation (seasons, arcs, sagas, volumes,
 * year spans, explicit episode ranges/lists, and non-episode screening).
 *
 * Pure, zero-dependency module shared across:
 *   - `anime-release-index/src/shiru/common/modules/seasonal/grab/` (live matcher `modalJudge.js`)
 *   - `shiru-extensions/src/matcher/common/modules/seasonal/grab/` (synced worker + `seed-store.mjs`)
 *   - `Shiru/common/modules/seasonal/grab/` (client-side `possiblyInaccurate.js` / `rankedModal.js`)
 *
 * Design invariant:
 *   - Rule out a release ONLY when every plausible numbering scheme (TVDB, Toei, Crunchyroll,
 *     Funimation, Netflix, Viz, BD/DVD) agrees the release cannot contain the target episode.
 *   - Confirm/promote a release ONLY when an explicit episode range/list, verified bounds, or
 *     an unambiguous full-arc/season match clearly covers the target episode as real video.
 *   - Leave genuinely ambiguous releases (`[HatSubs] One Piece (BD 1080p 10-bit)`) untouched
 *     so they stay in `Unconfirmed`.
 */

const MB = 1024 * 1024
const DASH = '[-~–\u2014～]'

/**
 * Authoritative multi-scheme episode tables for major long-running single-AniList-entry shows.
 *
 * For `seasons[s]`, each entry is an array of `[lo, hi]` intervals across ALL known release
 * numbering schemes (TVDB/Toei/Crunchyroll, Funimation, Netflix, Viz, DVD/BD). Optional
 * `schemeSeasons` maps explicit scheme hints (`nf`, `funi`, `bd`, `cr`) to tighter bounds
 * when the release title explicitly identifies its distribution source.
 *
 * For `arcs`, `confirmable: true` indicates an unambiguous arc/saga name whose episode bounds
 * do not conflict across schemes. `hi: null` denotes an open-ended current arc.
 */
export const LONG_RUNNING_CATALOG = Object.freeze({
  // One Piece (1999–present, single AniList entry, 1184+ eps)
  21: {
    startYear: 1999,
    maxEpsPerYear: 52,
    maxSeason: 22,
    titleRx: /\bone\s*piece\b|海贼王|海賊王|ワンピース/i,
    arcs: [
      { re: /\beast\s*blue\b|东海篇|イーストブルー/i, lo: 1, hi: 61, confirmable: true },
      { re: /\b(?:alabasta|arabasta)\b|アラバスタ/i, lo: 62, hi: 135, confirmable: true },
      { re: /\b(?:sky\s*island|skypiea|jaya)\b|空島|スカイピア/i, lo: 136, hi: 206, confirmable: true },
      { re: /\b(?:water\s*7|water\s*seven|enies\s*lobby|cp9)\b|ウォーターセブン|エニエス/i, lo: 207, hi: 325, confirmable: true },
      { re: /\bthriller\s*bark\b|スリラーバーク/i, lo: 326, hi: 384, confirmable: true },
      { re: /\b(?:summit\s*war|sabaody|amazon\s*lily|impel\s*down|marineford)\b|頂上戦争|マリンフォード/i, lo: 385, hi: 516, confirmable: true },
      { re: /\bfish-?\s*man\s*island\b|魚人島/i, lo: 517, hi: 574, confirmable: true },
      { re: /\bpunk\s*hazard\b|パンクハザード/i, lo: 575, hi: 628, confirmable: true },
      { re: /\bdress\s*rosa\b|ドレスローザ/i, lo: 629, hi: 746, confirmable: true },
      { re: /\b(?:zou|silver\s*mine)\b|ゾウ編/i, lo: 747, hi: 782, confirmable: true },
      { re: /\bwhole\s*cake(?:\s*island)?\b|ホールケーキアイランド/i, lo: 783, hi: 891, confirmable: true },
      { re: /\b(?:reverie|levely)\b|世界会議/i, lo: 878, hi: 891, confirmable: true },
      { re: /\bwano(?:\s*(?:kuni|country|arc))?\b|ワノ国/i, lo: 892, hi: 1085, confirmable: true },
      { re: /\begghead(?:\s*(?:island|arc))?\b|エッグヘッド/i, lo: 1086, hi: 1155, confirmable: true },
      { re: /\belbaph?\b|エルバフ/i, lo: 1156, hi: null, confirmable: true }
    ],
    seasons: {
      1: [[1, 62]],
      2: [[54, 143]],
      3: [[78, 92], [144, 206]],
      4: [[92, 130], [206, 263]],
      5: [[131, 143], [264, 336]],
      6: [[144, 195], [337, 384]],
      7: [[196, 228], [385, 456]],
      8: [[229, 263], [457, 516]],
      9: [[264, 336], [517, 574]],
      10: [[337, 381], [575, 628]],
      11: [[382, 407], [629, 746]],
      12: [[408, 421], [747, 782]],
      13: [[422, 458], [783, 891]],
      14: [[457, 516], [892, 1085]],
      15: [[517, 578], [1086, 1250]],
      16: [[575, 628]],
      17: [[629, 746]],
      18: [[747, 782]],
      19: [[783, 891]],
      20: [[892, 1085]],
      21: [[1086, 1185]],
      22: [[1123, 1300]]
    },
    schemeSeasons: {
      nf: {
        1: [[1, 61]], 2: [[62, 77]], 3: [[78, 92]], 4: [[93, 130]], 5: [[131, 143]],
        6: [[144, 195]], 7: [[196, 228]], 8: [[229, 263]], 9: [[264, 336]], 10: [[337, 381]],
        11: [[382, 407]], 12: [[408, 421]], 13: [[422, 458]], 14: [[459, 516]], 15: [[517, 578]],
        16: [[579, 628]], 17: [[629, 746]], 18: [[747, 782]], 19: [[783, 891]], 20: [[892, 1085]],
        21: [[1086, 1185]]
      },
      funi: {
        1: [[1, 53]], 2: [[54, 143]], 3: [[144, 205]], 4: [[206, 263]], 5: [[264, 336]],
        6: [[337, 384]], 7: [[385, 456]], 8: [[457, 516]], 9: [[517, 574]], 10: [[575, 628]],
        11: [[629, 746]], 12: [[747, 782]], 13: [[783, 891]], 14: [[892, 1085]]
      }
    },
    excludedSpinoffs: [
      /\bheart\s+of\s+gold\b|ハートオブゴールド/i,
      /\b3d2y\b/i,
      /\bepisode\s+of\s+(?:luffy|nami|merry|sabo|east\s*blue|skypiea|alabasta|chopper)\b/i,
      /\bhand\s+island\b/i,
      /\bfilm\s*(?:red|gold|z)\b/i,
      /\bstrong\s*world\b|\bstampede\b/i,
      /\bone\s+piece\s+heroines\b/i,
      /\bmonsters\s*[:：]\s*103\b/i,
      /2年重聚人物志|重聚人物志|\[\s*日志\s+/
    ]
  },

  // Detective Conan / Case Closed (1996–present, single AniList entry, 1224+ eps)
  235: {
    startYear: 1996,
    maxEpsPerYear: 46,
    maxSeason: 35,
    titleRx: /\b(?:detective\s+conan|case\s+closed|meitantei\s+conan|detektiv\s+conan|d[eé]tective\s+conan)\b|名侦探柯南|名探偵コナン/i,
    arcs: [],
    seasons: {
      1: [[1, 42]], 2: [[27, 85]], 3: [[53, 128]], 4: [[80, 173]], 5: [[105, 218]],
      6: [[163, 262]], 7: [[194, 303]], 8: [[219, 344]], 9: [[263, 383]], 10: [[304, 424]],
      11: [[345, 459]], 12: [[384, 490]], 13: [[425, 520]], 14: [[460, 561]], 15: [[491, 601]],
      16: [[521, 641]], 17: [[562, 680]], 18: [[602, 723]], 19: [[642, 762]], 20: [[681, 803]],
      21: [[724, 844]], 22: [[763, 886]], 23: [[804, 926]], 24: [[845, 964]], 25: [[887, 992]],
      26: [[927, 1028]], 27: [[965, 1067]], 28: [[993, 1108]], 29: [[1029, 1147]], 30: [[1068, 1200]],
      31: [[1109, 1260]]
    },
    excludedSpinoffs: [
      /\bzero\s*(?:no|['’]?s)\s*tea\s*time\b/i,
      /\bwild\s+police\s+story\b|警校篇/i,
      /\bcul?prit\s+hanzawa\b/i,
      /\bmagic\s+kaito\b/i,
      /\bepisode\s*["'“]?one["'”]?\b|真[•·]?第一集/i,
      /\bkid\s+vs\.?\s*komei\b/i,
      /\bcrimson\s+love\s+letter\b|\bzero\s+the\s+enforcer\b|\bscarlet\s+(?:bullet|alibi)\b|\bblack\s+iron\s+submarine\b|\bmillion-?dollar\s+pentagram\b|\bbride\s+of\s+halloween\b/i,
      /绯色的不在场证明|緋色の不在証明|映前总集篇|联动特别篇|剧场版|劇場版/
    ]
  },

  // Naruto (2002–2007, 220 eps)
  20: {
    startYear: 2002,
    maxEpsPerYear: 52,
    maxSeason: 9,
    episodes: 220,
    titleRx: /\bnaruto\b(?!.*shipp?u+den)|火影忍者(?!.*疾[风風])/i,
    arcs: [
      { re: /\bland\s+of\s+waves\b/i, lo: 1, hi: 19, confirmable: true },
      { re: /\bchunin\s+exams?\b/i, lo: 20, hi: 67, confirmable: true },
      { re: /\bkonoha\s+crush\b/i, lo: 68, hi: 80, confirmable: true },
      { re: /\bsearch\s+for\s+tsunade\b/i, lo: 81, hi: 100, confirmable: true },
      { re: /\bsasuke\s+retrieval\b/i, lo: 107, hi: 135, confirmable: true }
    ],
    seasons: {
      1: [[1, 57]], 2: [[27, 100]], 3: [[53, 141]], 4: [[81, 183]], 5: [[105, 220]],
      6: [[131, 160]], 7: [[159, 185]], 8: [[184, 210]], 9: [[197, 220]]
    },
    excludedSpinoffs: [
      /\bshipp?u+den\b|疾[风風][传傳]/i,
      /\bboruto\b/i,
      /\brock\s+lee\b/i
    ]
  },

  // Naruto Shippuden (2007–2017, 500 eps)
  1735: {
    startYear: 2007,
    maxEpsPerYear: 52,
    maxSeason: 21,
    episodes: 500,
    titleRx: /\bnaruto\s*[:：-]?\s*shipp?u+den\b|火影忍者.*疾[风風][传傳]/i,
    arcs: [
      { re: /\bkazekage\s+rescue\b/i, lo: 1, hi: 32, confirmable: true },
      { re: /\bpain['’]?s?\s+assault\b/i, lo: 152, hi: 175, confirmable: true },
      { re: /\bfive\s+kage\s+summit\b/i, lo: 197, hi: 214, confirmable: true }
    ],
    seasons: {
      1: [[1, 32]], 2: [[33, 53]], 3: [[54, 71]], 4: [[72, 88]], 5: [[89, 112]],
      6: [[113, 143]], 7: [[144, 151]], 8: [[152, 175]], 9: [[176, 196]], 10: [[197, 221]],
      11: [[222, 242]], 12: [[243, 275]], 13: [[276, 295]], 14: [[296, 320]], 15: [[321, 348]],
      16: [[349, 361]], 17: [[362, 372]], 18: [[373, 393]], 19: [[394, 413]], 20: [[414, 479]],
      21: [[480, 500]]
    },
    excludedSpinoffs: [
      /\bboruto\b/i,
      /\brock\s+lee\b/i,
      /\bthe\s+lost\s+tower\b|\bblood\s+prison\b|\broad\s+to\s+ninja\b|\bwill\s+of\s+fire\b/i
    ]
  },

  // Bleach (2004–2012, 366 eps; TYBW is separate AniList entries)
  269: {
    startYear: 2004,
    maxEpsPerYear: 52,
    maxSeason: 16,
    episodes: 366,
    titleRx: /\bbleach\b/i,
    arcs: [
      { re: /\b(?:the\s+substitute|shinigami[\s-]+daikou)\b/i, lo: 1, hi: 20, confirmable: true },
      { re: /\bsoul[\s-]+society\b/i, lo: 21, hi: 63, confirmable: true },
      { re: /\bbount\b/i, lo: 64, hi: 109, confirmable: true },
      { re: /\barrancar\b/i, lo: 110, hi: 167, confirmable: true },
      { re: /\bhueco[\s-]+mundo\b/i, lo: 132, hi: 167, confirmable: true },
      { re: /\bfake\s+karakura\b/i, lo: 213, hi: 316, confirmable: true },
      { re: /\bfullbring|lost\s+agent\b/i, lo: 343, hi: 366, confirmable: true }
    ],
    seasons: {
      1: [[1, 20]], 2: [[21, 41]], 3: [[42, 63]], 4: [[64, 91]], 5: [[92, 109]],
      6: [[110, 131]], 7: [[132, 151]], 8: [[152, 167]], 9: [[168, 189]], 10: [[190, 205]],
      11: [[206, 212]], 12: [[213, 229]], 13: [[230, 265]], 14: [[266, 316]], 15: [[317, 342]],
      16: [[343, 366]]
    },
    excludedSpinoffs: [
      /\bthousand-?\s*year\s+blood\s+war\b|\bsennen\s+kessen\b|\btybw\b/i,
      /\bburn\s+the\s+witch\b/i,
      /\bbleach\s+kai\b/i,
      /\bmemories\s+of\s+nobody\b|\bdiamond\s*dust\s+rebellion\b|\bfade\s+to\s+black\b|\bhell\s+verse\b/i
    ]
  },

  // Gintama (2006–2010, 201 eps; Gintama', Gintama°, Gintama., Silver Soul are separate AniList entries)
  918: {
    startYear: 2006,
    maxEpsPerYear: 52,
    maxSeason: 4,
    episodes: 201,
    titleRx: /\bgintama\b|银魂|銀魂/i,
    arcs: [],
    seasons: {
      1: [[1, 49]], 2: [[50, 99]], 3: [[100, 150]], 4: [[151, 201]]
    },
    excludedSpinoffs: [
      /\bthe\s+final\b|最终篇|最終篇/i,
      /\bbenizakura\b|\byorozuya\s+yo\s+eien\b|\benchousen\b|\bporori\b|\bsilver\s+soul\b|\bshirogane\s+no\s+tamashii\b/i,
      /gintama['’´°.]\s*(?:$|\(|\[|\/)/i,
      /银魂['’´°.]|銀魂['’´°.]/
    ]
  },

  // Fairy Tail (2009–2013, 175 eps; 2014 / Final Season / 100 Years Quest are separate AniList entries)
  6702: {
    startYear: 2009,
    maxEpsPerYear: 52,
    maxSeason: 6,
    episodes: 175,
    titleRx: /\bfairy\s*tail\b|妖精的尾巴|魔導少年/i,
    arcs: [
      { re: /\boraci[oó]n\s+seis\b/i, lo: 49, hi: 68, confirmable: true },
      { re: /\bedolas\b/i, lo: 76, hi: 95, confirmable: true },
      { re: /\btenrou\s+island\b/i, lo: 96, hi: 122, confirmable: true },
      { re: /\bgrand\s+magic\s+games\b/i, lo: 151, hi: 175, confirmable: true }
    ],
    seasons: {
      1: [[1, 48]], 2: [[49, 72], [49, 96]], 3: [[73, 100], [97, 150]],
      4: [[101, 124], [151, 175]], 5: [[125, 150]], 6: [[151, 175]]
    },
    excludedSpinoffs: [
      /\b100\s+years?\s+quest\b/i,
      /\bfinal\s+(?:season|series)\b/i,
      /\bdragon\s+cry\b|\bphoenix\s+priestess\b|\bfairy\s*tail\s+zero\b/i
    ]
  },

  // Dragon Ball (1986–1989, 153 eps)
  223: {
    startYear: 1986,
    maxEpsPerYear: 52,
    maxSeason: 5,
    episodes: 153,
    titleRx: /\bdragon\s*ball\b(?!\s*(?:z|gt|super|kai|daima)\b)/i,
    arcs: [
      { re: /\bemperor\s+pilaf\b/i, lo: 1, hi: 13, confirmable: true },
      { re: /\bred\s+ribbon\b/i, lo: 29, hi: 68, confirmable: true },
      { re: /\bking\s+piccolo\b/i, lo: 102, hi: 122, confirmable: true },
      { re: /\bpiccolo\s+jr\.?\b/i, lo: 123, hi: 153, confirmable: true }
    ],
    seasons: {
      1: [[1, 28]], 2: [[29, 57]], 3: [[58, 83]], 4: [[84, 122]], 5: [[123, 153]]
    },
    excludedSpinoffs: [
      /\bdragon\s*ball\s*(?:z|gt|super|kai|daima)\b|\bdbz\b/i
    ]
  },

  // Dragon Ball Z (1989–1996, 291 eps)
  813: {
    startYear: 1989,
    maxEpsPerYear: 52,
    maxSeason: 9,
    episodes: 291,
    titleRx: /\b(?:dragon\s*ball\s*z|dbz)\b/i,
    arcs: [
      { re: /\bsaiyan\s+saga\b/i, lo: 1, hi: 39, confirmable: true },
      { re: /\bnamek\s+saga\b/i, lo: 40, hi: 74, confirmable: true },
      { re: /\bfrieza\s+saga\b/i, lo: 75, hi: 107, confirmable: true },
      { re: /\bandroids?\s+saga\b/i, lo: 118, hi: 139, confirmable: true },
      { re: /\bcell(?:\s+games)?\s+saga\b/i, lo: 140, hi: 194, confirmable: true },
      { re: /\b(?:majin\s+buu|buu)\s+saga\b/i, lo: 220, hi: 291, confirmable: true }
    ],
    seasons: {
      1: [[1, 39]], 2: [[40, 74]], 3: [[75, 107]], 4: [[108, 139]], 5: [[140, 165]],
      6: [[166, 194]], 7: [[195, 219]], 8: [[220, 253]], 9: [[254, 291]]
    },
    excludedSpinoffs: [
      /\bdragon\s*ball\s*(?:gt|super|daima)\b/i,
      /\bbattle\s+of\s+gods\b|\bresurrection\s*['’]?f\b|\bsuper\s+hero\b/i
    ]
  },

  // Pokémon Original Series (1997–2002, 276 eps; AG/DP/BW/XY/SM/Journeys/Horizons are separate AniList entries)
  527: {
    startYear: 1997,
    maxEpsPerYear: 55,
    maxSeason: 5,
    episodes: 276,
    titleRx: /\b(?:pok[eé]mon|pocket\s+monsters?)\b/i,
    arcs: [
      { re: /\bindigo\s+league\b/i, lo: 1, hi: 82, confirmable: true },
      { re: /\borange\s+islands?\b/i, lo: 83, hi: 118, confirmable: true },
      { re: /\bjohto\s+journeys\b/i, lo: 117, hi: 159, confirmable: true },
      { re: /\bjohto\s+league\s+champions\b/i, lo: 158, hi: 211, confirmable: true },
      { re: /\bmaster\s+quest\b/i, lo: 210, hi: 276, confirmable: true }
    ],
    seasons: {
      1: [[1, 82]], 2: [[53, 118]], 3: [[117, 159]], 4: [[158, 211]], 5: [[210, 276]]
    },
    excludedSpinoffs: [
      /\b(?:diamond\s*(?:&|and)\s*pearl|black\s*(?:&|and)\s*white|best\s+wishes|sun\s*(?:&|and)\s*moon|advanced\s+generation|battle\s+frontier|ruby\s*(?:&|and)\s*sapphire|mystery\s+dungeon)\b/i,
      /\bpok[eé]mon\s+(?:generations|origins|chronicles|journeys|horizons|xy|xyz)\b/i,
      /\bs(?:1[6-9]|2[0-9])\b.*\b(?:xy|xyz|sun|moon|journeys|alola|galar|kalos)\b/i,
      /\b(?:xy|xyz|kalos|alola|galar|paldea|sinnoh|unova|hoenn)\b/i
    ]
  },

  // Hunter x Hunter (2011) (2011–2014, 148 eps)
  11061: {
    startYear: 2011,
    maxEpsPerYear: 52,
    maxSeason: 6,
    episodes: 148,
    titleRx: /\bhunter\s*[x×]\s*hunter\b/i,
    arcs: [
      { re: /\bhunter\s+exam\b/i, lo: 1, hi: 26, confirmable: true },
      { re: /\bheavens?\s+arena\b/i, lo: 27, hi: 38, confirmable: true },
      { re: /\byorknew\b/i, lo: 39, hi: 58, confirmable: true },
      { re: /\bgreed\s+island\b/i, lo: 59, hi: 75, confirmable: true },
      { re: /\bchimera\s+ant\b/i, lo: 76, hi: 136, confirmable: true },
      { re: /\belection\b/i, lo: 137, hi: 148, confirmable: true }
    ],
    seasons: {
      1: [[1, 58]], 2: [[27, 38], [59, 75]], 3: [[39, 58], [76, 148]],
      4: [[59, 75]], 5: [[76, 136]], 6: [[137, 148]]
    },
    schemeSeasons: {
      nf: {
        1: [[1, 26]], 2: [[27, 38]], 3: [[39, 58]], 4: [[59, 75]], 5: [[76, 136]], 6: [[137, 148]]
      },
      bd: {
        1: [[1, 58]], 2: [[59, 75]], 3: [[76, 148]]
      }
    },
    excludedSpinoffs: [
      /\bphantom\s+rouge\b|\bthe\s+last\s+mission\b/i
    ]
  },

  // InuYasha (2000–2004, 167 eps; The Final Act is separate AniList entry)
  249: {
    startYear: 2000,
    maxEpsPerYear: 52,
    maxSeason: 7,
    episodes: 167,
    titleRx: /\binu-?\s*yasha\b|犬夜叉/i,
    arcs: [],
    seasons: {
      1: [[1, 27]], 2: [[28, 54]], 3: [[55, 82]], 4: [[83, 110]],
      5: [[111, 138]], 6: [[139, 167]], 7: [[161, 167]]
    },
    excludedSpinoffs: [
      /\bthe\s+final\s+act\b|\bkanketsu-?\s*hen\b|完结篇|完結編/i,
      /\byashahime\b/i
    ]
  },

  // Black Clover (2017–2021, 170 eps)
  97940: {
    startYear: 2017,
    maxEpsPerYear: 52,
    maxSeason: 4,
    episodes: 170,
    titleRx: /\bblack\s+clover\b/i,
    arcs: [],
    seasons: {
      1: [[1, 51]], 2: [[52, 102]], 3: [[103, 154]], 4: [[155, 170]]
    },
    excludedSpinoffs: [/\bsword\s+of\s+the\s+wizard\s+king\b/i]
  },

  // Boruto: Naruto Next Generations (2017–2023, 293 eps)
  98659: {
    startYear: 2017,
    maxEpsPerYear: 52,
    maxSeason: 25,
    episodes: 293,
    titleRx: /\bboruto\b/i,
    arcs: [],
    seasons: { 1: [[1, 66]] },
    excludedSpinoffs: []
  },

  // Yu Yu Hakusho (1992–1994, 112 eps)
  392: {
    startYear: 1992,
    maxEpsPerYear: 52,
    maxSeason: 4,
    episodes: 112,
    titleRx: /\byu\s*yu\s*hakusho\b/i,
    arcs: [
      { re: /\bspirit\s+detective\b/i, lo: 1, hi: 25, confirmable: true },
      { re: /\bdark\s+tournament\b/i, lo: 26, hi: 66, confirmable: true },
      { re: /\bchapter\s+black\b/i, lo: 67, hi: 94, confirmable: true },
      { re: /\bthree\s+kings\b/i, lo: 95, hi: 112, confirmable: true }
    ],
    seasons: {
      1: [[1, 25]], 2: [[26, 66]], 3: [[67, 94]], 4: [[95, 112]]
    },
    excludedSpinoffs: []
  },

  // D.Gray-man (2006–2008, 103 eps)
  1482: {
    startYear: 2006,
    maxEpsPerYear: 52,
    maxSeason: 4,
    episodes: 103,
    titleRx: /\bd\.?\s*gray-?\s*man\b/i,
    arcs: [],
    seasons: {
      1: [[1, 51]], 2: [[27, 103]], 3: [[52, 77]], 4: [[78, 103]]
    },
    excludedSpinoffs: [/\bhallow\b/i]
  }
})

/** Look up a catalog entry by AniList ID (preferred) or fallback title match. */
export function lookupLongRunningShow (anilistId, titles = []) {
  const id = Number(anilistId)
  if (Number.isSafeInteger(id) && LONG_RUNNING_CATALOG[id]) return LONG_RUNNING_CATALOG[id]
  if (Array.isArray(titles) && titles.length) {
    const joined = titles.filter(Boolean).join(' ')
    if (joined) {
      for (const entry of Object.values(LONG_RUNNING_CATALOG)) {
        if (entry.titleRx && entry.titleRx.test(joined)) return entry
      }
    }
  }
  return null
}

const RES_NOISE_RE = /\b(?:2160|1440|1080|720|576|540|480|360)[pi]\b|\b\d{3,4}\s*[x×]\s*\d{3,4}\b/gi
const CODEC_NOISE_RE = /\b(?:[xh]\.?26[45]|hevc|avc|av1|hi10p?|10-?bits?|8-?bits?|aac\d*(?:\.\d+)?|ddp?\d*(?:\.\d+)?|ac-?3|e-?ac-?3|flac(?:x\d)?|opus\d*(?:\.\d+)?|dts(?:-?hd)?|rv10|divx\d*(?:\.\d+)?|\d+(?:\.\d+)?\s*(?:k?hz|fps|[kmg]b(?:ps)?|ch))\b/gi
const CRC_NOISE_RE = /[[(][0-9a-f]{8}[\])]/gi
const YEAR_SPAN_RE = /(?<!\d)((?:19|20)\d{2})\s*(?:[-~–—]|to|[àa]|through)\s*((?:19|20)\d{2})(?!\d)/giu
const SET_RANGE_RE = new RegExp(
  `(?<![\\p{L}\\d])(?:vol(?:ume)?s?|dis[ck]s?|box(?:es)?(?:\\s*sets?)?|sets?|movies?|films?|seasons?|saisons?|temporadas?|stagion[ei]|staffeln?|ovas?|oads?|specials?|parts?|cours?|voyages?)\\.?[\\s._([{]*0*\\d{1,3}\\s*(?:${DASH}|[+&,/]|\\bto\\b|\\band\\b|\\bthrough\\b)\\s*(?:(?:vol|s|season|part)\\.?\\s*)?0*\\d{1,3}(?!\\d)`,
  'giu'
)
const SEASON_SHORT_RANGE_RE = new RegExp(`(?<![\\p{L}\\d])S0*\\d{1,2}\\s*(?:${DASH}|[+&,/]|\\bto\\b)\\s*S?0*\\d{1,2}(?![\\d]|\\s*E\\d)`, 'giu')
const FULL_SERIES_RE = /\b(?:complete\s*(?:series|serie|batch|collection|anime)|full\s*series|whole\s*series|entire\s*series|all\s*episodes|int[eé]grale?)\b/iu
const VIDEO_MARKER_RE = /\b(?:2160|1440|1080|720|576|540|480|360)[pi]\b|\b(?:[xh]\.?26[45]|hevc|avc|av1|xvid|divx|rmvb|rv10|bd(?:rip|mv|iso)?|blu-?ray|dvd(?:rip|iso)?|web-?(?:dl|rip)|hdtv|remux|mkv|mp4|avi)\b/i

/** Extract explicit closed year spans like `1999-2012` or `1996 à 2022`. */
export function extractYearSpan (title) {
  const s = String(title || '')
  YEAR_SPAN_RE.lastIndex = 0
  let best = null
  let m
  while ((m = YEAR_SPAN_RE.exec(s)) !== null) {
    const a = Number(m[1])
    const b = Number(m[2])
    if (a >= 1960 && b >= a && b <= 2035) {
      if (!best || b > best[1]) best = [a, b]
    }
  }
  return best
}

/**
 * Extract volume range `[lo, hi]` or single volume `n` (e.g. `Vol.1-9`, `Vol.001`, `Box 1`, `Box Set 2`).
 */
export function extractVolumeOrBox (title) {
  const s = String(title || '')
  const vr = /(?<![\p{L}\d])vol(?:ume)?s?\.?\s*0*(\d{1,3})\s*[-~–—]\s*(?:vol\.?\s*)?0*(\d{1,3})(?!\d)/iu.exec(s)
  if (vr) {
    const lo = Number(vr[1])
    const hi = Number(vr[2])
    if (lo >= 1 && hi >= lo && hi <= 200) return { kind: 'vol', lo, hi }
  }
  const vs = /(?<![\p{L}\d])vol(?:ume)?\.?\s*0*(\d{1,3})(?!\d|\s*[-~–—]\s*\d)/iu.exec(s)
  if (vs) {
    const n = Number(vs[1])
    if (n >= 1 && n <= 200) return { kind: 'vol', lo: n, hi: n }
  }
  const br = /(?<![\p{L}\d])(?:bd|dvd|blu-?ray)?[\s_-]*box(?:\s*set)?s?\.?\s*0*(\d{1,2})\s*[-~–—]\s*0*(\d{1,2})(?!\d)/iu.exec(s)
  if (br) {
    const lo = Number(br[1])
    const hi = Number(br[2])
    if (lo >= 1 && hi >= lo && hi <= 50) return { kind: 'box', lo, hi }
  }
  const bs = /(?<![\p{L}\d])(?:bd|dvd|blu-?ray)?[\s_-]*box(?:\s*set)?\.?\s*0*(\d{1,2})(?!\d|\s*[-~–—]\s*\d)/iu.exec(s)
  if (bs) {
    const n = Number(bs[1])
    if (n >= 1 && n <= 50) return { kind: 'box', lo: n, hi: n }
  }
  return null
}

/**
 * Extract explicit episode coverage from a release title:
 *   - `ranges`: array of `[lo, hi]` absolute episode ranges
 *   - `seasonRelativeRanges`: array of `{ season, lo, hi }` (e.g. `S17E01-E13`)
 *   - `list`: Set<number> when an explicit comma/slash-separated episode list is given
 *   - `single`: number | null for a clear single-episode release
 */
export function extractTitleEpisodeCoverage (title) {
  const raw = String(title || '').trim()
  if (!raw) return { ranges: [], seasonRelativeRanges: [], list: null, single: null }

  const ranges = []
  const seasonRelativeRanges = []

  // 1. Explicit `S##E##-E##` ranges first (before cleaning strips S##).
  const seRangeRe = new RegExp(`(?<![\\p{L}\\d])S0*(\\d{1,2})[\\s._-]*E0*(\\d{1,4})(?:v\\d)?\\s*${DASH}\\s*(?:S0*\\d{1,2}[\\s._-]*)?E?0*(\\d{1,4})(?!\\d)`, 'giu')
  let m
  while ((m = seRangeRe.exec(raw)) !== null) {
    const sNum = Number(m[1])
    const lo = Number(m[2])
    const hi = Number(m[3])
    if (hi > lo && hi <= 3000) {
      if (sNum <= 1 || lo >= 100) ranges.push([lo, hi])
      else seasonRelativeRanges.push({ season: sNum, lo, hi })
    }
  }

  // Strip noise (resolutions, codecs, CRCs, year spans, non-episode set/season/vol ranges)
  const cleaned = raw
    .replace(CRC_NOISE_RE, ' ')
    .replace(RES_NOISE_RE, ' ')
    .replace(CODEC_NOISE_RE, ' ')
    .replace(YEAR_SPAN_RE, ' ')
    .replace(SET_RANGE_RE, ' ')
    .replace(SEASON_SHORT_RANGE_RE, ' ')
    .replace(/\bS0*\d{1,2}[\s._-]*E0*\d{1,4}(?:\s*[-~–—]\s*E?\d{1,4})?/gi, ' ')
    .replace(/\bpart\s*\d+\s*\/\s*\d+\b/gi, ' ')
    .replace(/\bsets?\s*\d+(?:\s*[,&]\s*\d+)+/gi, ' ')

  // 2. Explicit comma- or slash-separated ascending episode list of 3+ numbers (`222,363,537,...` or `[779/780/781/782/783]`)
  let list = null
  const listRe = /(?<![\p{L}\d.])0*(\d{1,4})(?:\s*[-~–]\s*0*(\d{1,4}))?(?:\s*[,/]\s*0*(\d{1,4})(?:\s*[-~–]\s*0*(\d{1,4}))?){2,}(?![\d.]*\d)/gu
  const lm = listRe.exec(cleaned)
  if (lm) {
    const parts = lm[0].split(/[,/]/).map((p) => p.match(/\d+/g).map(Number))
    const valid = parts.every(([a, b = a], i) => a >= 1 && b >= a && b <= 3000 && (i === 0 || a > (parts[i - 1][1] ?? parts[i - 1][0])))
    if (valid) {
      list = new Set()
      for (const [a, b = a] of parts) {
        if (b - a > 500) { list = null; break }
        for (let n = a; n <= b; n++) list.add(n)
      }
    }
  }

  // 3. Explicit numeric episode ranges (`0001-1071+Movies`, `N446-456`, `358-385TV`, `253-265`, `266-316TV全集`, `143-175`, `01~148`)
  const rangeRe = new RegExp(
    `(?<![\\p{L}\\d.])(?:(?:ep(?:isode)?s?|eps|cap[ií]tulos?|第)\\.?\\s*|[EeNn](?=\\d{2,4}))?0*(\\d{1,4})(?:v\\d)?\\s*${DASH}\\s*(?:[EeNn](?=\\d{2,4}))?0*(\\d{1,4})(?:v\\d)?(?=$|[\\s)\\]}.,;:+/_|]|(?:tv|int|end|fin|raw|sub|dub|eng|eps?|episodes?|[话話集全])(?![a-z0-9]))`,
    'giu'
  )
  while ((m = rangeRe.exec(cleaned)) !== null) {
    const lo = Number(m[1])
    const hi = Number(m[2])
    if (lo < 1 || hi <= lo || hi > 3000) continue
    if (lo >= 1900 && hi >= 1900) continue
    if ([360, 480, 540, 576, 720, 1080, 2160].includes(hi) && lo <= 10) continue
    const before = cleaned.slice(Math.max(0, m.index - 18), m.index)
    if (/\b(?:season|part|cour|vol|volume|box|set|disc|disk|movie|film|ova|oad|special)\.?\s*$/i.test(before)) continue
    if (!/^0\d/.test(m[1]) && /^[1-9]\s+-\s+0?\d{1,2}$/.test(m[0]) && /[a-z0-9]\s+$/i.test(before) && !/\b(?:ep|eps|episodes?)\s*$/i.test(before)) continue
    ranges.push([lo, hi])
  }

  // 4. Consecutive 2-episode pairs: `[420 421]`, `[第869&870集]`, `19+20话`, `808&809集`
  const pairRe = /[[【]\s*0*(\d{2,4})\s+0*(\d{2,4})\s*[\]】]|第\s*0*(\d{1,4})\s*[&+]\s*0*(\d{1,4})\s*[集话話]|(?<!\d)0*(\d{2,4})\s*[&+]\s*0*(\d{2,4})\s*[集话話]/gu
  while ((m = pairRe.exec(cleaned)) !== null) {
    const a = Number(m[1] ?? m[3] ?? m[5])
    const b = Number(m[2] ?? m[4] ?? m[6])
    if (b === a + 1 && a >= 1 && b <= 3000 && !(a >= 1950 && a <= 2035)) {
      ranges.push([a, b])
    }
  }

  // 5. Explicit single episode (only when no range/list and no batch words)
  let single = null
  const isBatchWord = /\b(?:batch|complete|collection|full\s*series|seasons?|box\s*set|vol(?:ume)?s?)\b|全集|合集/i.test(raw)
  if (!ranges.length && !seasonRelativeRanges.length && !list && !isBatchWord) {
    const noNoise = raw.replace(CRC_NOISE_RE, ' ').replace(RES_NOISE_RE, ' ').replace(CODEC_NOISE_RE, ' ')
    const singlePatterns = [
      // S19.783 / S01E1085 (large absolute episode number or S01E##)
      /(?<![\p{L}\d])S0*(\d{1,2})[.\s_-]*(?:E0*(\d{1,4})|0*(\d{3,4}))(?=$|[^\p{L}\d])/iu,
      // ` - 702 `, ` - 0122 `
      /(?:^|\s)[-–—]\s*0*(\d{1,4})(?:v\d)?(?=\s|$|[[({._|])/u,
      // `[One_Piece_571]`, `Inu-Yasha_13`
      /[_\s]0*(\d{2,4})(?:v\d)?(?=\s*(?:[\]）】]|\.(?:mkv|mp4|avi|rmvb)$)|_)/u,
      // `[173]`, `[221]` (standalone bracketed 2-4 digit episode number)
      /[[【]\s*0*(\d{2,4})(?:v\d)?\s*[\]】]/u,
      // `One Piece 0122 Remaster` (4-digit zero-padded episode number)
      /(?<!\d)0(\d{3})(?:v\d)?(?=$|[\s[\]()._-])/u,
      // `[名侦探柯南 907 J联赛的保镖]` (CJK title followed by 2-4 digit ep number)
      /[\u4e00-\u9fff]\s+0*(\d{2,4})(?=\s+[\u4e00-\u9fffA-Za-z])/u,
      // `Episode 12`, `Ep. 1085`, `第1085话`
      /\bep(?:isode)?\.?\s*0*(\d{1,4})(?!\s*[-~–—]\s*\d)(?=$|[^\d])/iu,
      /第\s*0*(\d{1,4})\s*[话話集](?!\s*[-~–—])/u
    ]
    for (const rx of singlePatterns) {
      const sm = rx.exec(noNoise)
      if (!sm) continue
      let n = null
      if (rx === singlePatterns[0]) {
        const sNum = Number(sm[1])
        const epVal = Number(sm[2] ?? sm[3])
        if (sNum <= 1 || epVal >= 100) n = epVal
      } else {
        n = Number(sm[1])
      }
      if (Number.isFinite(n) && n >= 1 && n <= 3000 && !(n >= 1950 && n <= 2035) && ![360, 480, 540, 576, 720, 1080, 2160].includes(n)) {
        single = n
        break
      }
    }
  }

  return { ranges, seasonRelativeRanges, list, single }
}

/**
 * Extract season numbers explicitly stated in a title (ignoring `S01E1085` episode-addressed tags).
 * Returns `{ seasons: number[], hasRange: boolean, schemeHint: 'funi' | 'nf' | 'bd' | 'cr' | null }`.
 */
export function extractPackSeasons (title) {
  const raw = String(title || '')
  const stripped = raw
    .replace(/\bS0*\d{1,2}[\s._-]*E0*\d{1,4}(?:\s*[-~–—]\s*E?\d{1,4})?/gi, ' ')
    .replace(/\b(?:flac|l?pcm|alac|wav)[\s._-]*S(?:16|24|32)\b/gi, ' ')
    .replace(/[_.]+/g, ' ')

  const found = new Set()
  let hasRange = false

  const sRangeRe = /(?<![\p{L}\d])(?:(?:seasons?|saisons?|temporadas?|stagion[ei]|staffeln?|сезон\p{L}*)\s*|S)0*(\d{1,2})\s*(?:[-~–—]|to|through)\s*(?:(?:seasons?|saisons?|temporadas?|stagion[ei]|staffeln?)\s*|S)?0*(\d{1,2})(?![\dp])/giu
  let m
  while ((m = sRangeRe.exec(stripped)) !== null) {
    const lo = Number(m[1])
    const hi = Number(m[2])
    if (lo >= 1 && hi > lo && hi <= 40) {
      hasRange = true
      for (let i = lo; i <= hi; i++) found.add(i)
    }
  }

  const sPairRe = /(?<![\p{L}\d])(?:seasons?\s*|S)0*(\d{1,2})\s*(?:&|\+|and)\s*(?:seasons?\s*|S)?0*(\d{1,2})(?![\dp])/giu
  while ((m = sPairRe.exec(stripped)) !== null) {
    const a = Number(m[1])
    const b = Number(m[2])
    if (a >= 1 && a <= 40) found.add(a)
    if (b >= 1 && b <= 40) found.add(b)
  }

  const sSingleRe = /(?<![\p{L}\d])(?:(?:seasons?|saisons?|temporadas?|stagion[ei]|staffeln?|сезон\p{L}*)\s*0*(\d{1,2})|S0*(\d{1,2})(?![\d]|E\d)|(\d{1,2})(?:st|nd|rd|th)\s+season)/giu
  while ((m = sSingleRe.exec(stripped)) !== null) {
    const n = Number(m[1] ?? m[2] ?? m[3])
    if (n >= 1 && n <= 40) found.add(n)
  }
  const cjkRe = /第\s*([一二三四五六七八九]|\d{1,2})\s*[期季]/gu
  while ((m = cjkRe.exec(stripped)) !== null) {
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : ('一二三四五六七八九'.indexOf(m[1]) + 1)
    if (n >= 1 && n <= 40) found.add(n)
  }

  const schemeHint = /\bfuni(?:-?dl|\b)|\bfunimation\b/i.test(raw)
    ? 'funi'
    : /\bnf[\s._-]*web-?dl\b|\bnetflix\b/i.test(raw)
      ? 'nf'
      : /\b(?:blu-?ray|bdrip|bdmv|bd\s*1080p|bd\s*720p)\b/i.test(raw)
        ? 'bd'
        : /\bcr[\s._-]*web-?dl\b|\bcrunchyroll\b/i.test(raw)
          ? 'cr'
          : null

  return { seasons: [...found].sort((a, b) => a - b), hasRange, schemeHint }
}

/**
 * Detect non-episode / non-video / wrong-spinoff releases on a TV series.
 * Never flags genuine mega-packs that explicitly bundle the main TV series (`Complete Series + Movies`, `TV+Movies`).
 */
export function classifyNonEpisodeRelease (title, { size = 0, episodesCovered = 1, format = 'TV', catalogEntry = null } = {}) {
  const s = String(title || '').trim()
  if (!s) return null
  const fmt = String(format || 'TV').toUpperCase()
  const isSeries = fmt === 'TV' || fmt === 'TV_SHORT' || fmt === 'ONA'
  if (!isSeries) return null

  // True multi-work bundle containing the main TV series (never triggered by a spin-off's own episode range!)
  const hasExplicitSeriesBundle = FULL_SERIES_RE.test(s) ||
    /\b(?:tv\s*\+\s*(?:movies?|ova|sp)|series\s*\+\s*(?:movies?|ova|sp)|tv\+movie|tva\+movie|seasons?\s*0*1\s*[-~–—]|s0*1\s*[-~–—]\s*s?\d)\b/i.test(s)
  const hasPlusMovieRange = /\(\s*0*1\s*[-~–—]\s*\d{2,4}\s*\+\s*(?:movies?|specials?|ovas?)/i.test(s) ||
    /\bepisodes?\s*0*1\s*[-~–—]\s*\d{2,4}\s*[,+&]\s*(?:movies?|specials?|ovas?)/i.test(s) ||
    /\b0*1\s*[-~–—]\s*\d{2,4}\s*\.\s*\+\s*\.\s*movies?/i.test(s)

  // 1. Subtitles-only packs
  if (/\b(?:subtitles?\s*only|subs?\s*only|soft\s*subs?\s*only|subtitle\s+crunchy|ultimate\s+english\s+subtitles?|eng\s+subs?\s*$|\bsubtitles\s*$|cz\s+titulky\s*$)\b/i.test(s)) {
    const perEp = size > 0 ? size / Math.max(1, Number(episodesCovered) || 1) : 0
    if (!VIDEO_MARKER_RE.test(s) || (perEp > 0 && perEp < 15 * MB)) return 'subtitle_only'
  }
  if (/\bsubtitles?\b/i.test(s) && size > 0 && Number(episodesCovered) >= 10 && size / Number(episodesCovered) < 12 * MB) {
    return 'subtitle_only'
  }

  // 2. Audio-only packs
  if (/\b(?:english|japanese|dub(?:bed)?)\s+audio\b/i.test(s) && !/\b(?:dual|multi)[\s._-]*audio\b/i.test(s) && !VIDEO_MARKER_RE.test(s)) {
    return 'audio_only'
  }

  // 3. S00E## specials
  if (/\bS00[\s._-]*E\d+/i.test(s) && !/\bS0*[1-9]\d?[\s._-]*E\d+/i.test(s) && !hasExplicitSeriesBundle) {
    return 'wrong_kind'
  }

  // 4. Creditless OP/ED, MV, NCOP/NCED, standalone Extras, interviews
  if (/\b(?:nc(?:op|ed)\d*|creditless\s+(?:op|ed|opening|ending)|textless\s*(?:op|ed)?|op\s*&\s*ed\s*textless|uncut\s+openings?|(?:op|ed)\d+完整版mv)\b|完整版MV|\[访谈\]/iu.test(s) && !hasExplicitSeriesBundle && !/\+\s*nc(?:op|ed)/i.test(s)) {
    return 'wrong_kind'
  }
  if (/\bextras\s*$/i.test(s) && !hasExplicitSeriesBundle && !/\+/.test(s)) {
    return 'wrong_kind'
  }

  // 5. Movies-only / Films-only / OVAs-only / Specials-only
  if (!hasExplicitSeriesBundle && !hasPlusMovieRange) {
    const moviesOnly = /(?:\b(?:movies?|films?)\s*(?:\d+\s*[-~–—]\s*\d+|\(\d+\s*[-~–—]\s*\d+\)|\+\s*(?:specials?|ovas?))|\[\s*movies?\s*\]|剧场版|劇場版|\bmovie\s*\d+\b)/i.test(s)
    if (moviesOnly && !/\b(?:seasons?|s0*\d{1,2}|episodes?\s*\d|tv\s*series|tva)\b/i.test(s)) return 'wrong_kind'
    const specialsOnly = /\b(?:tv\s+special(?:s|\s+selection|\s+episodes?)|specials?\s*\(sp\d|\bsp0*\d{1,2}\b|\bova\s*0*\d{1,2}\b|\[\s*sp\s*\])|特别篇|特別篇/i.test(s)
    if (specialsOnly && !/\b(?:seasons?|episodes?\s*0*1\s*[-~]|complete\s+series|tv\s*\+)\b/i.test(s)) return 'wrong_kind'
  }

  // 6. Catalog-verified spin-offs / movies / sequel series that belong to a different AniList entry
  if (catalogEntry?.excludedSpinoffs?.length) {
    for (const rx of catalogEntry.excludedSpinoffs) {
      if (!rx.test(s)) continue
      // Only allow through when the main series itself is explicitly bundled (`Complete Series + 100 Years Quest`, `Naruto / Shippuuden / Boruto [Full Series]`)
      if (hasExplicitSeriesBundle) continue
      return 'spinoff'
    }
  }

  return null
}

/**
 * Evaluate whether a release `row` for `(anilistId, episode)` is:
 *   - `'confirmed'` (clearly covers `episode`, with optional `promote: true` for `possible` rows)
 *   - `'ruled_out'` (clearly belongs to another episode, season, arc, volume, or non-episode kind)
 *   - `'ambiguous'` (genuinely cannot be confirmed or ruled out -> stays in `Unconfirmed`)
 *
 * @param {any} row
 * @param {{ anilistId?: number, episode: number, totalEpisodes?: number | null, titles?: string[], format?: string, startYear?: number | null }} ctx
 * @returns {{ verdict: 'confirmed' | 'ruled_out' | 'ambiguous', reason: string | null, span?: [number, number] | null, promote?: boolean }}
 */
export function disambiguateLongRunningRelease (row, ctx = {}) {
  const ep = Number(ctx.episode)
  if (!row || !Number.isSafeInteger(ep) || ep <= 0) return { verdict: 'ambiguous', reason: null }
  if (row.receipt) return { verdict: 'confirmed', reason: 'receipt', promote: false }

  const title = String(row.title || row.name || '').trim()
  const catalog = lookupLongRunningShow(ctx.anilistId, ctx.titles)
  const totalEpisodes = Number(ctx.totalEpisodes) || Number(catalog?.episodes) || 0
  const isLongRunning = Boolean(catalog) || totalEpisodes >= 50
  const isSeadex = row.seadex === true || row.seadexBest === true
  const size = Number(row.size) || 0
  const episodesCovered = Number(row.episodesCovered) || 1
  const format = ctx.format || 'TV'

  // 1. Pre-computed verified file / cover bounds (`sureFrom`, `sureTo`, `sureGaps`, `episodeRange`)
  if (Array.isArray(row.episodeRange) && row.episodeRange.length === 2) {
    const rLo = Number(row.episodeRange[0])
    const rHi = Number(row.episodeRange[1])
    if (Number.isFinite(rLo) && Number.isFinite(rHi) && rHi >= rLo && (ep < rLo || ep > rHi)) {
      return { verdict: 'ruled_out', reason: 'wrong_episode' }
    }
  }
  if (Number(row.sureFrom) > 0 && ep < Number(row.sureFrom)) {
    return { verdict: 'ruled_out', reason: 'wrong_episode' }
  }
  if (Number(row.sureTo) > 0 && ep > Number(row.sureTo)) {
    return { verdict: 'ruled_out', reason: 'wrong_episode' }
  }
  if (Array.isArray(row.sureGaps) && row.sureGaps.includes(ep)) {
    return { verdict: 'ruled_out', reason: 'wrong_episode' }
  }

  const coverage = extractTitleEpisodeCoverage(title)

  // 2. Non-episode / non-video / sequel / spin-off screening (never drops SeaDex rows)
  if (!isSeadex) {
    const nonEp = classifyNonEpisodeRelease(title, { size, episodesCovered, format, catalogEntry: catalog })
    if (nonEp) return { verdict: 'ruled_out', reason: nonEp === 'spinoff' ? 'wrong_season' : 'wrong_episode' }
  }

  // 3. Explicit comma- or slash-separated episode list in title
  if (coverage.list && coverage.list.size >= 3) {
    if (!coverage.list.has(ep)) return { verdict: 'ruled_out', reason: 'wrong_episode' }
    return { verdict: 'confirmed', reason: 'explicit_list', promote: isSafeToPromote(title, size, coverage.list.size, row) }
  }

  // 4. Explicit season-relative range on a later season (`S17E01-E13` for Bleach TYBW, etc.)
  if (coverage.seasonRelativeRanges.length && !coverage.ranges.length && catalog) {
    let anySeasonCovers = false
    for (const sr of coverage.seasonRelativeRanges) {
      if (catalog.maxSeason && sr.season > catalog.maxSeason) continue
      const intervals = catalog.seasons?.[sr.season]
      if (!intervals) { anySeasonCovers = true; continue }
      for (const [sLo, sHi] of intervals) {
        const absLo = sLo + sr.lo - 1
        const absHi = Math.min(sHi + 2, sLo + sr.hi - 1)
        if (ep >= absLo && ep <= absHi) { anySeasonCovers = true; break }
      }
    }
    if (!anySeasonCovers) return { verdict: 'ruled_out', reason: 'wrong_season' }
  }

  // 5. Explicit absolute episode range(s) in title
  if (coverage.ranges.length) {
    const covering = coverage.ranges.find(([lo, hi]) => ep >= lo && ep <= hi)
    if (covering) {
      const [lo, hi] = covering
      const firstN = /\bfirst\s+(\d{1,2})\s+eps?\b/i.exec(title)
      if (firstN && ep > lo + Number(firstN[1]) - 1) {
        return { verdict: 'ruled_out', reason: 'wrong_episode' }
      }
      const spanLen = hi - lo + 1
      return {
        verdict: 'confirmed',
        reason: 'explicit_range',
        span: [lo, hi],
        promote: isSafeToPromote(title, size, spanLen, row)
      }
    }
    // Explicit episode range does NOT cover `ep` (e.g. `0001-1071` on ep 1085, `[266-316TV全集]` on ep 100)
    return { verdict: 'ruled_out', reason: 'wrong_episode' }
  }

  // 6. Explicit single episode number in title (including mis-flagged single files with small size < 5 GB)
  const clearlySingle = coverage.single != null && (row.isBatch !== true || (size > 0 && size < 5 * 1024 * MB) || (size === 0 && Number(episodesCovered) <= 1))
  if (clearlySingle) {
    if (coverage.single !== ep) {
      if (isLongRunning || (totalEpisodes > 0 && coverage.single <= totalEpisodes)) {
        return { verdict: 'ruled_out', reason: 'wrong_episode' }
      }
    } else if (isSafeToPromote(title, size, 1, row)) {
      return { verdict: 'confirmed', reason: 'explicit_single', span: [ep, ep], promote: true }
    }
  }

  const isSliced = /\b(?:part|pt|cour|voyage)\.?[\s_-]*\d+|\bvol(?:ume)?\.?[\s_-]*\d+|\bincompl[eè]te|\bpartial\b/i.test(title)
  const laterPart = /\b(?:part|pt|cour|voyage)\.?[\s_-]*0*([2-9]|\d{2})\b/i.exec(title)
  const volBox = extractVolumeOrBox(title)

  // On ep 1, a pack explicitly labeled `Part 2` / `Part 3` / `Vol 4-9` / `Box 2` cannot contain episode 1
  if (ep === 1 && !FULL_SERIES_RE.test(title)) {
    if (laterPart) return { verdict: 'ruled_out', reason: 'wrong_episode' }
    if (volBox && volBox.lo > 1) return { verdict: 'ruled_out', reason: 'wrong_episode' }
  }

  // 7. Named Arc / Saga resolution (catalog)
  if (catalog?.arcs?.length && !FULL_SERIES_RE.test(title)) {
    const matchedArcs = catalog.arcs.filter((a) => a.re.test(title))
    if (matchedArcs.length) {
      const anyCovers = matchedArcs.some((a) => ep >= a.lo && (a.hi == null || ep <= a.hi))
      if (!anyCovers) return { verdict: 'ruled_out', reason: 'wrong_episode' }
      if (volBox?.kind === 'vol' && volBox.lo === 1 && matchedArcs.length === 1) {
        const arc = matchedArcs[0]
        const maxEpsInVols = volBox.hi * 6
        if (ep > arc.lo + maxEpsInVols) {
          return { verdict: 'ruled_out', reason: 'wrong_episode' }
        }
      }
      if (matchedArcs.length === 1 && matchedArcs[0].confirmable && !isSliced && !volBox) {
        const a = matchedArcs[0]
        const spanLen = a.hi ? (a.hi - a.lo + 1) : Math.max(12, ep - a.lo + 1)
        return {
          verdict: 'confirmed',
          reason: 'arc_match',
          span: a.hi ? [a.lo, a.hi] : [a.lo, Math.max(ep, totalEpisodes || ep)],
          promote: isSafeToPromote(title, size, spanLen, row)
        }
      }
    }
  }

  // 8. Multi-scheme Season resolution (catalog + scheme-pinned + general long-running fallback)
  const { seasons, hasRange, schemeHint } = extractPackSeasons(title)
  if (seasons.length && !FULL_SERIES_RE.test(title)) {
    const seasonMap = (schemeHint && catalog?.schemeSeasons?.[schemeHint]) || catalog?.seasons || null
    if (seasonMap) {
      if (catalog.maxSeason && seasons.every((s) => s > catalog.maxSeason)) {
        return { verdict: 'ruled_out', reason: 'wrong_season' }
      }
      let anySchemeCovers = false
      if (hasRange && seasons.length >= 2) {
        const firstIntervals = seasonMap[seasons[0]] || catalog.seasons?.[seasons[0]] || null
        const lastKnownSeason = [...seasons].reverse().find((s) => seasonMap[s] || catalog.seasons?.[s])
        const lastIntervals = lastKnownSeason != null ? (seasonMap[lastKnownSeason] || catalog.seasons?.[lastKnownSeason]) : null
        if (!firstIntervals || !lastIntervals) {
          anySchemeCovers = true
        } else {
          const minLo = Math.min(...firstIntervals.map(([lo]) => lo))
          const maxHi = Math.max(...lastIntervals.map(([, hi]) => hi))
          if (ep >= minLo && ep <= maxHi) anySchemeCovers = true
        }
      } else {
        for (const s of seasons) {
          if (catalog.maxSeason && s > catalog.maxSeason) continue
          const intervals = seasonMap[s] || catalog.seasons?.[s]
          if (!intervals) { anySchemeCovers = true; break }
          if (intervals.some(([lo, hi]) => ep >= lo && ep <= hi)) {
            anySchemeCovers = true
            break
          }
        }
      }
      if (!anySchemeCovers) return { verdict: 'ruled_out', reason: 'wrong_season' }
      if (seasons.length === 1 && !isSliced && !volBox) {
        const intervals = seasonMap[seasons[0]]
        if (intervals?.length === 1 && ep >= intervals[0][0] && ep <= intervals[0][1]) {
          const spanLen = intervals[0][1] - intervals[0][0] + 1
          return {
            verdict: 'confirmed',
            reason: 'season_match',
            span: intervals[0],
            promote: isSafeToPromote(title, size, spanLen, row)
          }
        }
      }
    } else if (totalEpisodes >= 100) {
      if (seasons.length === 1 && seasons[0] === 1 && !hasRange && ep >= 95) {
        return { verdict: 'ruled_out', reason: 'wrong_season' }
      }
      if (seasons.length === 1 && seasons[0] === 1 && /\bpart\.?\s*0*1\b/i.test(title) && ep >= 45) {
        return { verdict: 'ruled_out', reason: 'wrong_episode' }
      }
    }
  }

  // 9. Explicit Year-Span upper bound (e.g. `1999-2012`, `1999-2001`, `1996-1997`)
  const startYear = Number(ctx.startYear) || Number(catalog?.startYear) || 0
  if (startYear > 0 && isLongRunning) {
    const ySpan = extractYearSpan(title)
    if (ySpan && ySpan[1] >= startYear) {
      const rate = Number(catalog?.maxEpsPerYear) || 54
      const maxReachable = (ySpan[1] - startYear + 1) * rate + 20
      if (ep > maxReachable) {
        return { verdict: 'ruled_out', reason: 'wrong_episode' }
      }
    }
  }

  // 10. Early Volume / Box ceiling on long-running shows (`catalog` or `totalEpisodes >= 80`, when no season prefix resets volume numbering)
  if ((Boolean(catalog) || totalEpisodes >= 80) && volBox && !seasons.length && !FULL_SERIES_RE.test(title)) {
    if (volBox.kind === 'vol' && volBox.lo <= 10) {
      if (ep > volBox.hi * 12 + 8) return { verdict: 'ruled_out', reason: 'wrong_episode' }
    } else if (volBox.kind === 'box' && volBox.lo === 1) {
      if ((Boolean(catalog) || totalEpisodes >= 150) && ep > volBox.hi * 55) return { verdict: 'ruled_out', reason: 'wrong_episode' }
    }
  }

  return { verdict: 'ambiguous', reason: null }
}

/**
 * Conservative guard before promoting a `name_unconfirmed` seed row into a confirmed bucket:
 * never promote non-video, tiny/subtitle-sized rows, ACGNX unconfirmed seedless rows, or
 * rows with dangerous files or non-name_unconfirmed reasons.
 */
function isSafeToPromote (title, size, spanLen, row) {
  if (!row) return false
  if (row.possibleReason && row.possibleReason !== 'name_unconfirmed' && row.possibleReason !== 'pack_slot_unproven') return false
  if (String(row.host || row.site || '').toLowerCase() === 'acgnx' && row.seeders == null) return false
  if (Array.isArray(row.dangerousFiles) && row.dangerousFiles.length) return false
  if (/\b(?:subtitles?|subs?\s*only|incomplete|partial|missing\s+ep|without\s+filler|no\s+filler|filler|4kids)\b/i.test(title)) return false
  if (!VIDEO_MARKER_RE.test(title) && !(size > 0)) return false
  if (size > 0 && spanLen >= 1 && size / spanLen < 25 * MB) return false
  return true
}
