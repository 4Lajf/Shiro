import App from './app.js'
// A TV, by the same test as support.js isTV: its name says so, or it has neither a pointer nor hover (a box with only a remote).
// The page is sized for a sofa (css.css :root.tv), and the TV-only rules apply wherever the TV keeps nothing (review of 4 Dec).
if (/TV|Leanback|AFT/i.test(navigator.userAgent) || matchMedia('(hover: none) and (pointer: none)').matches) document.documentElement.classList.add('tv')
new App()
