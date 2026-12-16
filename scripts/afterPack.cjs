'use strict'
/**
 * electron-builder afterPack 钩子：
 * 未配置 Apple 开发者证书时，对 macOS 产物做 ad-hoc 签名。
 * Apple Silicon 要求 arm64 应用必须带有有效签名，否则会被系统直接终止。
 */
const { execFileSync } = require('child_process')

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return
  if (process.env.CSC_LINK || process.env.CSC_NAME) return // 已配置正式证书时不覆盖
  const appName = context.packager.appInfo.productFilename
  const appPath = `${context.appOutDir}/${appName}.app`
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' })
  console.log('  • ad-hoc signed', appPath)
}