import { describe, expect, it } from 'vitest'
import { inAnyStore, NO_PHONE_APPS, phonesServed, readPhoneApps } from '../src/shared/phone-apps'

const ios = 'https://apps.apple.com/app/rolla/id1234567890'
const android = 'https://play.google.com/store/apps/details?id=one.rolla.app'

describe('where the phone app can be got', () => {
  it('reads the store pages the phone server tells', () => {
    expect(readPhoneApps({ relay: null, app: { ios, android } })).toEqual({ ios, android })
    expect(readPhoneApps({ app: { ios, android: null } })).toEqual({ ios, android: null })
  })

  it('has none for an older server or an answer that is something else', () => {
    for (const answer of [null, undefined, 'x', {}, { app: null }, { app: 'x' }, { app: { ios: 1, android: '' } }]) expect(readPhoneApps(answer)).toEqual(NO_PHONE_APPS)
  })

  it('takes only the stores’ own https addresses', () => {
    for (const page of ['http://apps.apple.com/app/id1', 'https://apps.apple.com.example.com/app', 'https://user@apps.apple.com/app', 'javascript:alert(1)', android]) {
      expect(readPhoneApps({ app: { ios: page } }).ios).toBeNull()
    }
  })

  it('says which phones it is for', () => {
    expect(phonesServed({ ios, android })).toBe('iPhone and Android')
    expect(phonesServed({ ios, android: null })).toBe('iPhone')
    expect(phonesServed({ ios: null, android })).toBe('Android')
    expect(inAnyStore(NO_PHONE_APPS)).toBe(false)
    expect(inAnyStore({ ios: null, android })).toBe(true)
  })
})
