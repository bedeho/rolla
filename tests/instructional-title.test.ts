import { describe, expect, it } from "vitest";
import { displayTitle } from "../src/shared/instructional-title";

describe("displayTitle", () => {
  it.each([
    ["Gordon Ryan - Systematically Attacking from Top Pins - Mount", "Systematically Attacking from Top Pins - Mount", "Gordon Ryan"],
    ["Mikey Musumeci - The De La Riva System Part 5_ Feeding Sleeves [8] Gi", "The De La Riva System Part 5: Feeding Sleeves", "Mikey Musumeci"],
    ["Mikey Musumeci - Collar And Sleeve System Part 1; Outside Control On The Knees [8] Gi (1080p)", "Collar And Sleeve System Part 1: Outside Control On The Knees", "Mikey Musumeci"],
    ["Game Theory by Tainan Dalpra", "Game Theory", "Tainan Dalpra"],
    ["Scientifically Shutting Down Modern Leg Attacks by Kade & Tye Ruotolo 1080p", "Scientifically Shutting Down Modern Leg Attacks", "Kade & Tye Ruotolo"],
    ["Lachlan Giles and Ariel Tabak - Guard Retention Anthology", "Guard Retention Anthology", "Lachlan Giles and Ariel Tabak"],
    ["Andre Galvao - Breaking Open The Secrets of Closed Guard (1080p aac)", "Breaking Open The Secrets of Closed Guard", "Andre Galvao"],
    ["Roger Gracie – The Closed Guard System", "The Closed Guard System", "Roger Gracie"],
    ["Kendall.Cross.-.Dynamic.Wrestling.Trips.and.Kick-Ups", "Dynamic Wrestling Trips and Kick-Ups", "Kendall Cross"],
    ["Michael Liera Jr. - Knee Shield (Winning Techniques)", "Knee Shield (Winning Techniques)", "Michael Liera Jr."],
  ])("splits %s", (raw, title, instructor) => {
    expect(displayTitle(raw)).toEqual({ title, instructor });
  });

  it.each([
    ["Atos BJJ On Demand - Weekly Series - 08 Set Ups From Closed Guard [7] 2h38m", "Atos BJJ On Demand - Weekly Series - 08 Set Ups From Closed Guard"],
    ["Gracie Bullyproof – Rules of Engagement", "Gracie Bullyproof – Rules of Engagement"],
    ["Master The Move - The Back Crucifix", "Master The Move - The Back Crucifix"],
    ["Submeta - Passing Collar Sleeve", "Submeta - Passing Collar Sleeve"],
    ["Mikey Berimbolo System Part 2", "Mikey Berimbolo System Part 2"],
    ["Galvao Style Back Attacks by Mica Galvao", "Galvao Style Back Attacks"],
  ])("keeps brands out of the instructor: %s", (raw, title) => {
    const result = displayTitle(raw);
    expect(result.title).toBe(title);
    if (raw.includes(" by ")) expect(result.instructor).toBe("Mica Galvao");
    else expect(result.instructor).toBeNull();
  });

  it("falls back to the raw title when cleaning leaves nothing", () => {
    expect(displayTitle("[8]")).toEqual({ title: "[8]", instructor: null });
  });
});

describe("displayTitle release noise", () => {
  it.each([
    ["Mica Galvao - Takedowns In The Gi", "Takedowns In The Gi", "Mica Galvao"],
    ["Keymaster by Nick Salles & Danny Maira (JiuJitsuX) MP4", "Keymaster", "Nick Salles & Danny Maira"],
    ["How To Beat Bigger Guys Open Guard Passing By Bruno Malfacine WEB-DL H264 ZED", "How To Beat Bigger Guys Open Guard Passing", "Bruno Malfacine"],
    ["1080p - How To Kill My Game Shutting Down The Over Under Pass by Bernardo Faria", "How To Kill My Game Shutting Down The Over Under Pass", "Bernardo Faria"],
    ["Loopchoke by Meregali", "Loopchoke", "Meregali"],
    ["Spider Guard Masterclass x264 SCUM", "Spider Guard Masterclass", null],
    ["Keenan Online - Mastering the Back", "Keenan Online - Mastering the Back", null],
    ["Purple Belt Essentials Program - Roger Gracie (1080p)", "Purple Belt Essentials Program - Roger Gracie", null],
  ])("cleans %s", (raw, title, instructor) => {
    expect(displayTitle(raw)).toEqual({ title, instructor });
  });
});
