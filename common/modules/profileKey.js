export function getProfileKey (profile) {
  return `${profile?.viewer?.data?.Viewer?.avatar ? 'anilist' : 'myanimelist'}:${profile?.viewer?.data?.Viewer?.id}`
}
