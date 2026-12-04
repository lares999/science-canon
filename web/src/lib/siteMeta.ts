// The maker and the live projects behind Viśvarūpa – one place for every link the About page, header, footer and
// ⌘K search show, so they never drift apart.

export const CREATOR = {
  name: "Himanshu Mohanty",
  role: "Software Engineer · Data & AI",
  website: "https://himabuilds.in/",
  websiteLabel: "himabuilds.in",
} as const;

export interface LineageProject {
  name: string;
  /** live site; absent for projects without a public deployment */
  url?: string;
  host?: string;
  blurb: string;
  current?: boolean;
}

/** The standalone Sacred Text graphs that led to Viśvarūpa, in the order they were built. */
export const LINEAGE: LineageProject[] = [
  { name: "VedAnvaya", url: "https://vedanvaya.vercel.app/", host: "vedanvaya.vercel.app",
    blurb: "Knowledge graph of the Vedic Saṃhitās" },
  { name: "GitaViśva", url: "https://gitaviswa.vercel.app/", host: "gitaviswa.vercel.app",
    blurb: "Verse-cited knowledge graph of the Bhagavad Gītā" },
  { name: "Upasarathi", url: "https://upasarathi.vercel.app/", host: "upasarathi.vercel.app",
    blurb: "The Principal Upaniṣads and AI alignment: śreyas vs. preyas" },
  { name: "Trikakosh", url: "https://trikakosh.pages.dev/", host: "trikakosh.pages.dev",
    blurb: "Kashmir Śaivism: the 36 tattvas, Spanda and the Śiva Sūtras" },
  { name: "KumoKG", url: "https://himanshumohanty-git24.github.io/kumokg/", host: "himanshumohanty-git24.github.io/kumokg",
    blurb: "Companion open-source workbench for finding links in the texts and checking their sources" },
  { name: "Viśvarūpa", blurb: "This unified, open-source platform bringing the Sacred Texts together", current: true },
];

/** ⌘K keywords that open the About page. */
export const ABOUT_KEYWORDS = ["About", "Himanshu Mohanty", "Himanshu", "himabuilds", "creator", "maker", "colophon",
  ...LINEAGE.filter((p) => !p.current).map((p) => p.name)];
