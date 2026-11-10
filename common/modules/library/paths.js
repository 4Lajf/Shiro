/**
 * The file's own name, without its folders (string splitting: this runs in the renderer). The resolver reads its argument as a release name:
 * given a whole Windows path it took "C:\Users\...\[Group] Show" for the title, and no scanned file matched (2026-11-10).
 *
 * @param {string} filePath
 * @returns {string}
 */
export function fileNameOf (filePath) {
  const parts = String(filePath || '').replace(/\\/g, '/').split('/').filter(Boolean)
  return parts[parts.length - 1] || ''
}
