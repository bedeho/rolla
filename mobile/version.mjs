#!/usr/bin/env node
// Keeps the phone app's version in one place, package.json. `npm version 1.1.0` runs this to copy it
// into the Xcode project, which can't read that file; the Android project reads it by itself.
//
// node version.mjs                             copy the version into the Xcode project
// node version.mjs --check [mobile-v1.1.0]     fail if the version differs anywhere (or from the tag)
//
// Build numbers are each store's own and stay in the projects: CURRENT_PROJECT_VERSION, versionCode.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const read = file => readFileSync(join(here, file), 'utf8')
const XCODE = 'ios/App/App.xcodeproj/project.pbxproj'
const { version } = JSON.parse(read('package.json'))
// The App Store takes nothing but three numbers.
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`The version must be three numbers, like 1.2.0, not ${version}.`)

if (process.argv[2] === '--check') {
  const problems = []
  const same = (where, found) => { if (found !== version) problems.push(`${where} says ${found ?? 'nothing'}, not ${version}`) }
  const settings = name => [...read(XCODE).matchAll(new RegExp(`\\b${name} = ([^;]+);`, 'g'))].map(match => match[1])

  const lock = JSON.parse(read('package-lock.json'))
  same('package-lock.json', lock.version)
  same('package-lock.json (packages)', lock.packages[''].version)
  const versions = settings('MARKETING_VERSION')
  if (!versions.length) same('The Xcode project', undefined)
  for (const found of versions) same('The Xcode project', found)
  if (new Set(settings('CURRENT_PROJECT_VERSION')).size !== 1) problems.push('The Xcode project has no single build number for Debug and Release')
  if (!/^\s*versionName appVersion$/m.test(read('android/app/build.gradle'))) problems.push('android/app/build.gradle no longer takes versionName from package.json')
  const tag = process.argv[3]
  if (tag && tag !== `mobile-v${version}`) problems.push(`The tag is ${tag}, not mobile-v${version}`)

  if (problems.length) {
    console.error(`${problems.join('\n')}\nSet the version with \`npm version <x.y.z> --no-git-tag-version\` in mobile/.`)
    process.exit(1)
  }
  console.log(`The phone app is ${version} everywhere.`)
} else {
  writeFileSync(join(here, XCODE), read(XCODE).replace(/\bMARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${version};`))
  console.log(`The Xcode project is now ${version}.`)
}
