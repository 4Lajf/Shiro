const verifiedMpv = require('./verifiedMpv.cjs')

module.exports = async function beforePack (context) {
  await verifiedMpv(context)
}
