import '../preload/webviewPolyfills.js'
import App from './app.js'
import { TV_AGENT } from './support.js'
// A TV, by the same test as support.js isTV: its name says so, or it has neither a pointer nor hover (a box with only a remote).
// The page is sized for a sofa (css.css :root.tv), and the TV-only rules apply wherever the TV keeps nothing (review of 4 Dec).
if (document.documentElement.classList.contains('tv') || TV_AGENT.test(navigator.userAgent) || matchMedia('(hover: none) and (pointer: none)').matches) {
  document.documentElement.classList.add('tv')
  document.documentElement.classList.remove('phone')
} else {
  document.documentElement.classList.add('phone')
}
new App()
