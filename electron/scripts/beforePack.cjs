const verifiedElectron = require('./verifiedElectron.cjs')
const verifiedMpv = require('./verifiedMpv.cjs')
const verifiedFfmpeg = require('./verifiedFfmpeg.cjs')

module.exports = async function beforePack (context) {
  await verifiedElectron(context)
  await verifiedMpv(context)
  await verifiedFfmpeg(context)
}
