// Share copy of the app's fixed pages (crawler meta tags and /api/og?type=page&page=…).
export const PAGES = {
  cosmos: ["The 3D Cosmos · Viśvarūpa", "Every entity of every Sacred Text in one sky: one galaxy per text around the golden core of cross-text hubs."],
  renaissance: ["Open Renaissance · Viśvarūpa", "Coverage of the canon, how to add a Sacred Text, and the remote MCP server that lets any AI cite Viśvarūpa verse by verse."],
  about: ["About · Viśvarūpa", "Who built Viśvarūpa and why: an open, verse-cited knowledge graph of classical Indian Sacred Texts."],
  compare: ["Comparator · Viśvarūpa", "The Rāmāyaṇa and the Mahābhārata side by side: two topologies of dharma, computed from the verse-cited graph."],
  paths: ["Sūtra Path · Viśvarūpa", "Trace the verse-cited thread between any two figures, places or concepts across nine Sacred Texts: every hop stands on its verse."],
  concepts: ["Concept Evolution · Viśvarūpa", "Watch one concept travel through the Sacred Texts that attest it, verse by verse, from the Vedas to Kashmir Śaivism."],
  chains: ["Karma Chains · Viśvarūpa", "Curses, boons, vows and dharma conflicts traced hop by hop through the epics; every hop cites its verse."],
};

/** a name as a title shows it (data labels such as the Aṣṭāvakra Gītā's "aṣṭāvakra" keep their own case) */
export const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
