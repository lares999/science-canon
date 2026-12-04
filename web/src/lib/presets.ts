// Curated entry doors into the cross-canon graph: the Sūtra Path presets and the Home trails. Endpoints are entity /
// hub ids from data/api-index.json (verified against the compiled graph: tests/test_api_index.py · api/_tests).

export interface PathPreset { id: string; label: string; from: string; to: string; blurb: string }

/** five one-click Sūtra Paths across the canon */
export const PATH_PRESETS: PathPreset[] = [
  { id: "abhinavagupta-hanuman", label: "Abhinavagupta → Hanumān", from: "trika:person/abhinavagupta", to: "canon:person/hanuman",
    blurb: "From Kashmir Śaivism's great commentator to the Rāmāyaṇa's devotee" },
  { id: "ashtavakra-karna", label: "Aṣṭāvakra → Karṇa", from: "ashta:person/ashtavakra", to: "mbh:person/karna",
    blurb: "From Janaka's teacher of non-duality to the Mahābhārata's tragic warrior" },
  { id: "ishvara-ravana", label: "Patañjali's Īśvara → Rāvaṇa", from: "yoga:concept/ishvara", to: "ram:person/ravana",
    blurb: "From the Yoga Sūtras' Lord of surrender to the king of Laṅkā" },
  { id: "agni-devi", label: "Vedic Agni → the Devī", from: "veda:person/agni", to: "devi:person/devi",
    blurb: "From the Ṛgveda's fire to Caṇḍikā of the Devī Māhātmya" },
  { id: "draupadi-naciketas", label: "Draupadī → Naciketas", from: "mbh:person/draupadi", to: "upan:person/nachiketas",
    blurb: "From the Pāṇḍavas' queen to the Kaṭha Upaniṣad's seeker" },
];

/** flagship concepts for the Concept Evolution switcher (hub slugs; /concepts/<slug>) */
export const FLAGSHIP_CONCEPTS = ["maya", "shakti", "dharma", "atman", "purusha", "yoga", "prana", "shiva", "janaka"];

/** the four first-visit trails on Home */
export const TRAILS = [
  { id: "verse-travels", title: "How One Verse Travels 2,500 Years", kicker: "bg:2.19 · Gītā ↔ Mahābhārata ↔ Kaṭha",
    route: { view: "explore", slug: "bhagavad-gita", read: "2", locus: "bg:2.19" } },
  { id: "bhishma-vow", title: "The Vow That Felled Bhīṣma", kicker: "Ambā → Śikhaṇḍin → Bhīṣma · karma chain",
    route: { view: "explore", slug: "mahabharata", tab: "chains", chain: "chain-006" } },
  { id: "maya-evolution", title: "The Evolution of Māyā Across 8 Texts", kicker: "Across the texts · Māyā",
    route: { view: "concepts", hub: "maya" } },
  { id: "ashtavakra-karna", title: "Connect Aṣṭāvakra to Karṇa", kicker: "Sūtra Path · live, verse by verse",
    route: { view: "paths", from: "ashta:person/ashtavakra", to: "mbh:person/karna" } },
] as const;
