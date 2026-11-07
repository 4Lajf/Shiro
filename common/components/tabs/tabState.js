/**
 * Which tab label and which panel a `Tabs` group shows. Labels and panels register in markup order and pair up by position.
 *
 * A tab can be selected before its panel exists: Settings opened from another screen ("Set up Usenet" asks for Seasonal) mounts
 * every label, and the asked label selects itself, before any panel has registered. The asked position is then kept and its
 * panel is shown the moment it registers; until then no panel shows, so the first tab's page never flashes in its place. Before
 * this, the panel fell back to the first one (Player) while the sidebar marked Seasonal.
 *
 * @param {<T>(value: T) => { set: (v: T) => void, update: (fn: (v: T) => T) => void }} writable the app's store factory
 */
export function createTabState (writable) {
  /** @type {object[]} */
  const tabs = []
  /** @type {object[]} */
  const panels = []
  const selectedTab = writable(null)
  const selectedPanel = writable(null)
  /** The position asked for before its panel registered; -1 when none waits. */
  let waiting = -1

  /** @param {object} tab @returns {() => void} unregister */
  function registerTab (tab) {
    tabs.push(tab)
    selectedTab.update((current) => current || tab)
    return () => {
      const i = tabs.indexOf(tab)
      if (i < 0) return
      tabs.splice(i, 1)
      selectedTab.update((current) => (current === tab ? tabs[i] || tabs[tabs.length - 1] || null : current))
    }
  }

  /** @param {object} panel @returns {() => void} unregister */
  function registerPanel (panel) {
    panels.push(panel)
    if (waiting === panels.length - 1) {
      waiting = -1
      selectedPanel.set(panel)
    } else if (waiting < 0) {
      selectedPanel.update((current) => current || panel)
    }
    return () => {
      const i = panels.indexOf(panel)
      if (i < 0) return
      panels.splice(i, 1)
      selectedPanel.update((current) => (current === panel ? panels[i] || panels[panels.length - 1] || null : current))
    }
  }

  /** @param {object} tab */
  function selectTab (tab) {
    const i = tabs.indexOf(tab)
    if (i < 0) return
    selectedTab.set(tab)
    if (panels[i]) {
      waiting = -1
      selectedPanel.set(panels[i])
    } else {
      waiting = i
      selectedPanel.set(null)
    }
  }

  return { registerTab, registerPanel, selectTab, selectedTab, selectedPanel }
}
