import { describe, expect, it } from 'vitest'
import { nameVideos } from '../src/shared/video-names'

const videos = (titles: string[], folder = () => '') => titles.map((title, index) => ({ id: `v${index}`, title, sourcePath: `/Library/Course/${folder()}${title}.mp4` }))
const inFolders = (folders: Record<string, string[]>) => Object.entries(folders).flatMap(([folder, titles]) => titles.map(title => ({ id: `${folder}/${title}`, title, sourcePath: `/Library/Course/${folder ? `${folder}/` : ''}${title}.mp4` })))
const names = (titles: string[]) => [...nameVideos(videos(titles)).names.values()]
const outline = (list: Parameters<typeof nameVideos>[0]) => { const { names, sections } = nameVideos(list); return sections.map(section => [section.title, section.videoIds.map(id => names.get(id))]) }

describe('names of videos, from their files', () => {
  it.each([
    ['04 - Breaking_the_Grip_from_Guard.mp4-688167722', 'Breaking the Grip from Guard'],
    ['s1e02 Ultimate Aim', 'Ultimate Aim'],
    ['3_how_to_position_body_in_collar_sleeve', 'How to Position Body in Collar Sleeve'],
    ['4. BackTakeFromArmDrag', 'Back Take From Arm Drag'],
    ['01 Recognizing-The-Scenario', 'Recognizing The Scenario'],
    ['210326 Closed Guard Bottom – Shutting Down Grips', 'Closed Guard Bottom – Shutting Down Grips'],
    ['27 - KNEE BAR FROM DLR', 'Knee Bar from DLR'],
    ['Part 5_ Feeding the Sleeves', 'Part 5: Feeding the Sleeves'],
    ['04 - High Posture⧸Low Mount', 'High Posture/Low Mount'],
    ['15 6 Point Sweep (1080p_aac) (recovered portions)', '6 Point Sweep'],
    ['02 1. Seated Guard', 'Seated Guard'],
    ['Leg Drag Pass', 'Leg Drag Pass'],
  ])('%s', (title, name) => expect(names([title])).toEqual([name]))

  it('keeps numbers that belong to the name', () => {
    expect(names(['04 - 2 On 1', '02 5 Things to Think About', '1 - 50-50', '3 ways to finish', '05.2-On-1 Stepping on the Armpit', '23 22. 90-90 Get Up'])).toEqual(
      ['2 On 1', '5 Things to Think About', '50-50', '3 Ways to Finish', '2-On-1 Stepping on the Armpit', '90-90 Get Up'])
  })

  it('names files that differ only by a number after that number', () => {
    expect(names(['Mount by Gordon Ryan Vol 1_HD', 'Mount by Gordon Ryan Vol 2_HD'])).toEqual(['Volume 1', 'Volume 2'])
    expect(names(['Half Guard Part 1', 'Half Guard Part 2', 'Half Guard Part 3'])).toEqual(['Part 1', 'Part 2', 'Part 3'])
    expect(names(['Galvao-StyleBackAttacks1.mp4', 'Galvao-StyleBackAttacks2.mp4'])).toEqual(['Video 1', 'Video 2'])
    expect(names(['1', '2', '3'])).toEqual(['Video 1', 'Video 2', 'Video 3'])
  })

  it('leaves out the course name that the files repeat, also where it was cut short', () => {
    expect(names(['Omoplata Setup - Art of Jiu Jitsu', 'Triangle Choke Details - Art of Jiu Jitsu-1', 'Longstep and Passing Options - Art of Jiu J', 'Sit Up Sweep - Art of Jiu Jitsu']))
      .toEqual(['Omoplata Setup', 'Triangle Choke Details', 'Longstep and Passing Options', 'Sit Up Sweep'])
    expect(names(['1-Welcome_Reverse_Kimura_System', '2-One_Arm_Cheater_Reverse_Kimura_System', '3-Middle_Range_Reverse_Kimura_System', '4-Long_Range_Reverse_Kimura_System'])).toEqual(['Welcome', 'One Arm Cheater', 'Middle Range', 'Long Range'])
  })

  it('never leaves a video without a name', () => {
    expect(names(['', ' .mp4', '___', '12', '(1080p)'])).toEqual(['Video 1', 'Video 2', 'Video 3', 'Video 4', 'Video 5'])
  })
})

describe('sections', () => {
  it('come from the folders the videos are in', () => {
    const list = inFolders({ '01 - CONCEPTS': ['1 Grips', '2 Posture', '3 Frames'], '02 - SWEEPS': ['1 Scissor', '2 Flower', '3 Pendulum'], '03 - SUBMISSIONS': ['1 Armbar', '2 Triangle', '3 Omoplata'] })
    expect(outline(list)).toEqual([['Concepts', ['Grips', 'Posture', 'Frames']], ['Sweeps', ['Scissor', 'Flower', 'Pendulum']], ['Submissions', ['Armbar', 'Triangle', 'Omoplata']]])
  })

  it('come from a pattern the names share, when there are no folders', () => {
    const titles = ['01 - POSITIONAL STUDIES 01 - OFF BALANCES', '02 - POSITIONAL STUDIES 02 - COMBINING', '03 - POSITIONAL STUDIES 03 - POSTURE', '04 - ESCAPING THE DE LA RIVA 01 - WINDSHIELD WIPER', '05 - ESCAPING THE DE LA RIVA 02  - DROPPING THE KNEE', '06 - ESCAPING THE DE LA RIVA 03 - CLEARING THE HOOK', '07 - SUBMISSIONS 01 - TOE HOLD', '08 - SUBMISSIONS 02 - KNEE BAR', '09 - SUBMISSIONS 03 - ARMBAR']
    expect(outline(videos(titles))).toEqual([
      ['Positional Studies', ['Off Balances', 'Combining', 'Posture']],
      ['Escaping the De La Riva', ['Windshield Wiper', 'Dropping the Knee', 'Clearing the Hook']],
      ['Submissions', ['Toe Hold', 'Knee Bar', 'Armbar']],
    ])
  })

  it('are left out of a short instructional, one without any, and one with a folder for every video', () => {
    const plain = ['Grips', 'Posture', 'Frames', 'Scissor Sweep', 'Flower Sweep', 'Pendulum Sweep', 'Armbar', 'Triangle', 'Omoplata']
    expect(nameVideos(videos(plain)).sections).toEqual([{ title: null, videoIds: plain.map((_, index) => `v${index}`) }])
    expect(nameVideos(inFolders({ A: ['1 Grips', '2 Posture'], B: ['1 Scissor', '2 Flower'] })).sections).toHaveLength(1)
    expect(nameVideos(inFolders(Object.fromEntries(plain.map(name => [name, [name]])))).sections).toHaveLength(1)
    expect(nameVideos([]).sections).toEqual([])
  })

  it('hold every video once, in the order given', () => {
    const list = inFolders({ '': ['Trailer'], '01 - Grips': ['1 Collar', '2 Sleeve', '3 Pants', '4 Belt'], '02 - Passes': ['1 Leg Drag', '2 Knee Cut', '3 Long Step', '4 Stack'] })
    const { sections } = nameVideos(list)
    expect(sections.map(section => section.title)).toEqual([null, 'Grips', 'Passes'])
    expect(sections.flatMap(section => section.videoIds)).toEqual(list.map(video => video.id))
  })
})
