// Built-in academy and platform labels: the team, academy or publisher an
// instructional comes from. Like instructors, they are applied from the
// instructional's title, folder and video titles, and an instructional
// imported from BJJ Fanatics gets the BJJ Fanatics label.
//
// Aliases must identify the academy on their own: "Atos" and "AOJ" do, a bare
// "Alliance" or "Unity" would not.

export interface BuiltinAcademy {
  id: string
  name: string
  description: string
  aliases?: string[]
  /** Full label ids this one implies, such as the instructor whose own platform it is. */
  implies?: string[]
}

export const ACADEMIES: BuiltinAcademy[] = [
  // Instructional platforms and publishers
  { id: 'bjj-fanatics', name: 'BJJ Fanatics', aliases: ['bjjfanatics', 'bjj fanatics com'], description: 'The largest publisher of jiu-jitsu instructionals, with courses from most top competitors and coaches.' },
  { id: 'submeta', name: 'Submeta', description: 'Online jiu-jitsu platform with structured courses and curricula.' },
  { id: 'jiujitsux', name: 'JiuJitsuX', aliases: ['jiu jitsu x', 'jjx'], description: 'Publisher of jiu-jitsu instructionals.' },
  { id: 'gracie-university', name: 'Gracie University', aliases: ['gracie bullyproof', 'bullyproof', 'gracie combatives', 'gracie kidsafe', 'gracie games'], description: 'The Gracie brothers\' online curriculum, including Gracie Combatives and the Gracie Bullyproof programme for children and parents.' },
  { id: 'because-jiujitsu', name: 'Because Jiu Jitsu', aliases: ['because jiujitsu', 'becausejiujitsu'], description: 'Online jiu-jitsu instruction platform.' },
  { id: 'flograppling', name: 'FloGrappling', aliases: ['flo grappling'], description: 'Grappling media platform with competition footage and technique videos.' },
  { id: 'jiu-jitsu-brotherhood', name: 'Jiu Jitsu Brotherhood', aliases: ['jj brotherhood', 'the jiu jitsu brotherhood'], description: 'Nicolas Gregoriades\'s school and online platform, known for fundamentals and connection.' },
  { id: 'keenan-online', name: 'Keenan Online', implies: ['instructor:keenan-cornelius'], description: 'Keenan Cornelius\'s own online platform for his instructionals.' },
  { id: 'bjj-globetrotters', name: 'BJJ Globetrotters', aliases: ['globetrotters'], description: 'Christian Graugart\'s international network of academies and camps.' },

  // Academies and teams
  { id: 'art-of-jiu-jitsu', name: 'Art of Jiu Jitsu', aliases: ['aoj', 'aoj plus', 'aojplus', 'art of jiujitsu'], description: 'The Mendes brothers\' academy in Costa Mesa, known for modern guard and its online AOJ+ platform.' },
  { id: 'atos', name: 'Atos', aliases: ['atos jiu jitsu', 'atos bjj', 'atos on demand', 'atos bjj on demand', 'atos jiu jitsu on demand'], description: 'André Galvão\'s team from San Diego, with world and ADCC champions; Atos On Demand is its online platform.' },
  { id: 'new-wave', name: 'New Wave Jiu Jitsu', aliases: ['new wave', 'new wave jiu jitsu', 'danaher death squad', 'dds'], description: 'John Danaher\'s team in Austin, which grew out of the Danaher Death Squad.' },
  { id: 'b-team', name: 'B-Team', aliases: ['b team', 'bteam', 'b team jiu jitsu'], description: 'Austin team founded by Craig Jones, Nicky Rodriguez and others.' },
  { id: 'tenth-planet', name: '10th Planet', aliases: ['10th planet jiu jitsu', 'tenth planet', '10th planet jj'], description: 'Eddie Bravo\'s no-gi system and network of academies, known for rubber guard, lockdown and the truck.' },
  { id: 'alliance', name: 'Alliance', aliases: ['alliance jiu jitsu', 'alliance bjj', 'team alliance'], description: 'One of the most successful competition teams, led by Fabio Gurgel.' },
  { id: 'gracie-barra', name: 'Gracie Barra', aliases: ['gb jiu jitsu'], description: 'Carlos Gracie Jr.\'s worldwide association of academies.' },
  { id: 'checkmat', name: 'Checkmat', aliases: ['check mat'], description: 'Brazilian competition team with academies worldwide.' },
  { id: 'unity', name: 'Unity Jiu Jitsu', aliases: ['unity bjj', 'unity jj'], description: 'New York competition team.' },
  { id: 'renzo-gracie-academy', name: 'Renzo Gracie Academy', aliases: ['renzo gracie jiu jitsu', 'renzo gracie association'], description: 'Renzo Gracie\'s academies, where John Danaher taught for many years.' },
  { id: 'marcelo-garcia-academy', name: 'Marcelo Garcia Academy', aliases: ['marcelo garcia jiu jitsu'], description: 'Marcelo Garcia\'s academy and online platform.' },
  { id: 'fight-sports', name: 'Fight Sports', description: 'Roberto "Cyborg" Abreu\'s team, based in Miami.' },
  { id: 'dream-art', name: 'Dream Art', description: 'Brazilian competition team.' },
  { id: 'ribeiro-jiu-jitsu', name: 'Ribeiro Jiu-Jitsu', aliases: ['ribeiro jiu jitsu', 'ribeiro bjj'], description: 'Saulo and Xande Ribeiro\'s association of academies.' },
  { id: 'nova-uniao', name: 'Nova União', aliases: ['nova uniao'], description: 'Brazilian team known for lightweight champions in jiu-jitsu and MMA.' },
  { id: 'gf-team', name: 'GF Team', aliases: ['gfteam'], description: 'Brazilian competition team from Rio de Janeiro.' },
  { id: 'carlson-gracie-team', name: 'Carlson Gracie Team', aliases: ['carlson gracie jiu jitsu'], description: 'Team carrying on Carlson Gracie\'s pressure-heavy style.' },
  { id: 'legion-ajj', name: 'Legion AJJ', aliases: ['legion american jiu jitsu'], description: 'Keenan Cornelius\'s academy in San Diego.' },
  { id: 'sbg', name: 'Straight Blast Gym', aliases: ['sbg', 'sbg university', 'sbg ireland'], description: 'Matt Thornton\'s association of gyms, known for the aliveness approach; includes SBG Ireland.' },
  { id: 'absolute-mma', name: 'Absolute MMA', aliases: ['absolute mma st kilda'], description: 'Melbourne academy where Lachlan Giles coaches.' },
  { id: 'brazilian-top-team', name: 'Brazilian Top Team', description: 'Team founded by Murilo Bustamante and Ricardo Liborio.' },
  { id: 'american-top-team', name: 'American Top Team', description: 'Florida MMA team co-founded by Ricardo Liborio.' },
  { id: 'tristar', name: 'Tristar Gym', aliases: ['tristar'], description: 'Firas Zahabi\'s MMA gym in Montreal.' },
]
