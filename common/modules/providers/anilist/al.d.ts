export type Media = {
  id: number
  idMal: number
  title: {
    romaji?: string
    english?: string
    native?: string
    userPreferred: string
  }
  description?: string
  endDate?: {
    year: number
    month: number
    day: number
  }
  startDate?: {
    year: number
    month: number
    day: number
  }
  season?: string
  seasonYear?: string
  type: string
  format: string
  status: string
  episodes?: number
  duration?: number
  averageScore?: number
  genres?: string[]
  tags?: {
    name: string
    rank: number
  }[]
  isFavourite: boolean
  coverImage?: {
    extraLarge: string
    medium: string
    color: string
  }
  source?: string
  countryOfOrigin?: string
  isAdult?: boolean
  bannerImage?: string
  synonyms?: string[]
  popularity: number
  favourites?: number
  stats: {
    scoreDistribution: {
      score: number
      amount: number
    }[]
  }
  nextAiringEpisode?: {
    episode: number
    airingAt: number
  }
  trailer?: {
    id: string
    site: string
  }
  externalLinks?: {
    site: string
    type?: string
    url?: string
  }[]
  streamingEpisodes?: {
    title: string
    thumbnail: string
  }[]
  mediaListEntry?: {
    id: number
    progress: number
    repeat: number
    status?: string
    customLists?: { name: string; enabled: boolean }[]
    score?: number
    updatedAt?: number
    startedAt?: {
      year: number
      month: number
      day: number
    }
    completedAt?: {
      year: number
      month: number
      day: number
    }
  }
  studios?: {
    nodes: {
      name: string
    }[]
  }
  airingSchedule?: {
    nodes?: {
      episode: number
      airingAt: number
    }[]
  }
  relations?: {
    edges: {
      relationType: string
      node: {
        id: number
        type: string
        format?: string
        seasonYear?: number
        episodes?: number
        title?: {
          romaji?: string
          english?: string
          native?: string
          userPreferred?: string
        }
        synonyms?: string[]
        /** A MUSIC entry's trailer is its music video (`showVideos.js` `musicVideos`); absent on the lean list fetch. */
        trailer?: {
          id: string
          site: string
        } | null
      }
    }[]
  }
  recommendations?: {
    edges?: {
      node: {
        rating: number
        mediaRecommendation: {
          id: number
        }
      }
    }[]
  }
}

export type Following = {
  score?: number
  status?: string
  progress?: number
  repeat?: number
  updatedAt?: number
  completedAt?: {
    year?: number | null
    month?: number | null
    day?: number | null
  }
  user: {
    id: number
    name: string
    about?: string
    siteUrl: string
    createdAt: string
    isBlocked: boolean
    isFollowing: boolean
    isFollower: boolean
    bannerImage?: string
    donatorBadge?: string
    moderatorRoles?: string[]
    options: {
      profileColor?: string
    }
    avatar: {
      large?: string
      medium: string
    }
    statistics: {
      anime: {
        count: number
        meanScore: number
        minutesWatched: number
        episodesWatched: number
        genres: {
          genre: string
          count: number
        }
      }
    }
  }
}

export type MediaListMedia = {
  id: number
  status: string
  mediaListEntry: {
    progress: number
  }
  nextAiringEpisode?: {
    episode: number
  }
  relations?: {
    edges: {
      relationType: string
      node: {
        id: number
        type: string
        format?: string
        episodes?: number
        title?: {
          romaji?: string
          english?: string
          native?: string
          userPreferred?: string
        }
        synonyms?: string[]
      }
    }[]
  }
}

export type MediaListCollection = {
  lists: {
    status: string
    entries: {
      media: Media
    }[]
  }[]
}

export type Viewer = {
  avatar: {
    medium: string
    large: string
  }
  name: string
  id: number
  mediaListOptions?: {
    /** User's preferred list scoring system (AniList ScoreFormat). */
    scoreFormat?: 'POINT_100' | 'POINT_10_DECIMAL' | 'POINT_10' | 'POINT_5' | 'POINT_3'
    animeList?: {
      customLists?: { name: string; enabled: boolean }[]
    }
  }
}

export type Query<T> = {
  data: T
}

export type PagedQuery<T> = Query<{
  Page: {
    pageInfo: {
      total: number
      perPage: number
      currentPage: number
      lastPage: number
      hasNextPage: boolean
    }
  } & T
}>

// TODO: error responses and nullish values
