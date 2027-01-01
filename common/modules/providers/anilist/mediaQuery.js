/**
 * The AniList media fields the app asks for (`anilist.js` searches), and the title it shows for a media.
 * Kept in a pure module without client/DOM imports so it can be reused cleanly in tests and helpers.
 */
export const queryObjects = /* js */`
id,
idMal,
title {
  romaji,
  english,
  native,
  userPreferred
},
description(asHtml: false),
endDate {
  year,
  month,
  day
},
startDate {
  year,
  month,
  day
},
season,
seasonYear,
format,
status,
episodes,
duration,
averageScore,
genres,
tags {
  name,
  rank,
  isGeneralSpoiler,
  isMediaSpoiler
},
isFavourite,
coverImage {
  extraLarge,
  medium,
  color
},
source,
countryOfOrigin,
isAdult,
bannerImage,
synonyms,
popularity,
favourites,
stats {
  scoreDistribution {
    score,
    amount
    }
},
nextAiringEpisode {
  airingAt,
  timeUntilAiring,
  episode
},
trailer {
  id,
  site
},
externalLinks {
  site,
  type,
  url
},
streamingEpisodes {
  title,
  thumbnail
},
mediaListEntry {
  id,
  progress,
  repeat,
  status,
  notes,
  private,
  customLists(asArray: true),
  score(format: POINT_10),
  scoreRaw: score(format: POINT_100),
  updatedAt,
  startedAt {
    year,
    month,
    day
  },
  completedAt {
    year,
    month,
    day
  }
},
airingSchedule(page: 1, perPage: 1000) {
  pageInfo {
    hasNextPage
  },
  nodes {
    episode,
    airingAt
  }
},
relations {
  edges {
    relationType(version:2),
    node {
      id,
      idMal,
      type,
      format,
      genres,
      isAdult,
      seasonYear,
      startDate { year, month, day },
      episodes,
      title {
        romaji,
        english,
        native,
        userPreferred
      },
      synonyms,
      trailer {
        id,
        site
      }
    }
  }
}`

/**
 * The media's display title: AniList's preferred title when signed in, else the romaji or English one by the title setting.
 * @param {any} media @param {{ signedIn?: boolean, titleLang?: string }} [o]
 */
export function mediaTitle (media, { signedIn = false, titleLang } = {}) {
  const preferredTitle = media?.title?.userPreferred
  if (signedIn) return preferredTitle
  if (titleLang === 'romaji') return media?.title?.romaji || preferredTitle
  else return media?.title?.english || preferredTitle
}

/**
 * The show's alternative title across the whole app: strictly Romaji when the main title is English,
 * or strictly English when the main title is Romaji. Never Japanese native script.
 * @param {any} media @param {{ signedIn?: boolean, titleLang?: string, shownTitle?: string }} [o]
 */
export function altMediaTitle (media, { signedIn = false, titleLang, shownTitle } = {}) {
  const shown = String(shownTitle ?? mediaTitle(media, { signedIn, titleLang }) ?? '').trim()
  if (!shown || !media?.title) return ''
  const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase()
  const romaji = String(media.title.romaji || '').trim()
  const english = String(media.title.english || '').trim()
  const otherRomaji = romaji && !sameName(romaji, shown) ? romaji : ''
  const otherEnglish = english && !sameName(english, shown) ? english : ''
  if (english && sameName(english, shown)) return otherRomaji
  if (romaji && sameName(romaji, shown)) return otherEnglish
  if (titleLang === 'romaji') return otherEnglish
  if (titleLang === 'english') return otherRomaji
  return otherEnglish || otherRomaji
}
