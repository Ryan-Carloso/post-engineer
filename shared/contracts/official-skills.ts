export interface OfficialSkillRecord {
  slug: string;
  hash: string;
  version: number;
}

export const OFFICIAL_SKILLS: readonly OfficialSkillRecord[] = [
  {
    "slug": "post-engineer-publish",
    "hash": "562645e8ccec92dfa3a8bc39a4c5deba0780439304cb22cc6fd3e16172f8cf09",
    "version": 1
  },
  {
    "slug": "post-engineer-experiments",
    "hash": "62d36e74adc810cbee21a6ef28f52421b968ae331b06b00e929a0193992b20cb",
    "version": 1
  }
];

export function findOfficialSkill(slug: string): OfficialSkillRecord | undefined {
  return OFFICIAL_SKILLS.find((skill) => skill.slug === slug);
}
