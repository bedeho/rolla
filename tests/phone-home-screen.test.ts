import { describe, expect, it } from 'vitest'
import { homeScreenGuide } from '../phone/src/home-screen'

const iphone = (rest: string) => `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ${rest}`
const android = (rest: string, device = 'K') => `Mozilla/5.0 (Linux; Android 10; ${device}) AppleWebKit/537.36 (KHTML, like Gecko) ${rest}`
const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15'
const icons = (userAgent: string, touch = 5) => homeScreenGuide(userAgent, touch)?.steps.map(step => step.icon)

describe('how to put the phone page on the Home Screen', () => {
  it("follows where each version of Safari keeps Share", () => {
    expect(icons(iphone('Version/27.0 Mobile/15E148 Safari/604.1'))).toEqual(['lines', 'share', 'chevron', 'add'])
    expect(icons(iphone('Version/26.1 Mobile/15E148 Safari/604.1'))).toEqual(['dots', 'share', 'chevron', 'add'])
    expect(icons(iphone('Version/18.5 Mobile/15E148 Safari/604.1'))).toEqual(['share', 'add'])
  })

  it('tells an iPad from a Mac, and shows nothing on a computer', () => {
    expect(homeScreenGuide(mac, 5)?.steps[0].text).toContain('at the top')
    expect(homeScreenGuide(mac, 0)).toBeNull()
    expect(homeScreenGuide('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/143.0.0.0 Safari/537.36', 10)).toBeNull()
  })

  it.each([
    ['Chrome', iphone('CriOS/143.0.0.0 Mobile/15E148 Safari/604.1')],
    ['Firefox', iphone('FxiOS/146.0 Mobile/15E148 Safari/605.1.15')],
    ['Edge', iphone('Version/18.0 EdgiOS/143.0.0.0 Mobile/15E148 Safari/604.1')],
    ['Chrome', android('Chrome/143.0.0.0 Mobile Safari/537.36')],
    ['Samsung Internet', android('SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36')],
    ['Edge', android('Chrome/143.0.0.0 Mobile Safari/537.36 EdgA/143.0.0.0')],
    ['Firefox', 'Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0'],
  ])('knows %s from the others built on the same engine', (browser, userAgent) => {
    expect(homeScreenGuide(userAgent, 5)).toMatchObject({ browser, canAdd: true })
  })

  it('leads out of a page opened inside another app, which has no Home Screen button', () => {
    expect(homeScreenGuide(iphone('Mobile/15E148 Instagram 400.0'), 5)?.canAdd).toBe(false)
    expect(homeScreenGuide(android('Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36', 'Pixel 9; wv'), 5)?.canAdd).toBe(false)
  })
})
