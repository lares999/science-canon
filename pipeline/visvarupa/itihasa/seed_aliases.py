"""Hand-curated alias seeds for the epics (Layer 2). Compiled into packs/<epic>/alias_registry.json by `tag`.

Line format:  kind|class|Label[@slug]|alias, alias*, alias!, alias~|Alias:prior, …
  *  ambiguous (shared by several persons: patronymics, matronymics, generic epithets)
  !  also an ordinary Sanskrit word (bhīma "terrible", hari "monkey", aṅgada "armlet") → never auto-resolved
  ~  later-tradition name (not used by the critical text)
Names are IAST stems/citation forms. Ambiguity is ALSO auto-detected when two entities share a key.
"""

MBH = r"""
person|human|Arjuna|Dhanañjaya, Phalguna, Savyasācin, Kirīṭin, Guḍākeśa, Bībhatsu, Jiṣṇu, Vijaya*!, Śvetavāhana, Kapidhvaja, Pārtha*, Kaunteya*, Bhārata*, Kurunandana*, Pāṇḍava*, Kṛṣṇa*, Pāṇḍuputra*, Indrasuta, Kuruśreṣṭha*, Kurusattama*, Paraṃtapa*|Pārtha:0.8,Kaunteya:0.6
person|human|Yudhiṣṭhira|Dharmarāja*, Dharmaputra, Ajātaśatru, Kaunteya*, Pārtha*, Bhārata*, Pāṇḍava*, Kuruśreṣṭha*, Kururāja*, Kauravya*, Dharmātman*|Dharmarāja:0.85
person|human|Bhīma@bhima|Bhīmasena, Vṛkodara, Pārtha*, Kaunteya*, Pāṇḍava*, Vāyuputra*, Māruti*, Bhīma!
person|human|Nakula|Mādreya*, Pāṇḍava*, Mādrīputra*, Nākuli~
person|human|Sahadeva|Mādreya*, Pāṇḍava*, Mādrīputra*
person|human|Draupadī|Kṛṣṇā*, Pāñcālī, Yājñasenī, Drupadātmajā, Pārṣatī*, Sairandhrī, Draupadi
person|human|Karṇa|Rādheya, Sūtaputra, Sūtaja, Vaikartana, Vasuṣeṇa, Aṅgarāja, Kaunteya*, Sūryaputra, Ādhirathi, Rādhāsuta|Kaunteya:0.05
person|human|Kuntī|Pṛthā, Kuntibhojasutā, Kunti
person|human|Mādrī|Mādravatī
person|human|Pāṇḍu|Pāṇḍurāja, Kauravya*, Bhārata*
person|human|Dhṛtarāṣṭra|Prajñācakṣus, Ambikāsuta, Ambikeya, Kauravya*, Bhārata*, Kurusattama*, Kururāja*, Vaicitravīrya*|Bhārata:0.4
person|human|Gāndhārī|Saubalī, Saubaleyī, Gāndhārarājaputrī
person|human|Vidura|Kṣattṛ, Kṣattā, Dāsīputra, Vaicitravīrya*
person|human|Bhīṣma|Devavrata, Gāṅgeya, Śāṃtanava, Śaṃtanava, Śāntanava, Pitāmaha*, Kurupitāmaha, Bhārata*, Kauravya*, Kuruvṛddha, Āpageya, Nadīja
person|human|Śaṃtanu|Śantanu, Śāṃtanu, Pratīpaputra
person|devi|Gaṅgā|Bhāgīrathī, Jāhnavī
person|human|Satyavatī|Gandhavatī, Yojanagandhā, Dāśeyī, Kālī*, Matsyagandhā
person|rishi|Vyāsa|Kṛṣṇa Dvaipāyana, Dvaipāyana, Bādarāyaṇa, Pārāśarya, Satyavatīsuta, Vedavyāsa, Kṛṣṇa*
person|rishi|Parāśara|Śaktiputra
person|human|Citrāṅgada|
person|human|Vicitravīrya|
person|human|Ambā|Kāśirājasutā*, Kāśīsutā*
person|human|Ambikā|Kāśirājasutā*
person|human|Ambālikā|Kāśirājasutā*
person|human|Duryodhana|Suyodhana, Dhārtarāṣṭra*, Kauravya*, Gāndhārīputra*, Kururāja*, Kurupati*, Kuruśreṣṭha*|Dhārtarāṣṭra:0.6
person|human|Duḥśāsana|Dhārtarāṣṭra*, Dauḥśāsana~
person|human|Vikarṇa|Dhārtarāṣṭra*
person|human|Duḥśalā|
person|human|Yuyutsu|Vaiśyāputra, Dhārtarāṣṭra*
person|human|Śakuni|Saubala, Gāndhārarāja, Saubaleya
person|human|Droṇa|Droṇācārya, Bhāradvāja*, Kumbhayoni, Kalaśaja, Ācārya*
person|human|Kṛpa|Śāradvata, Gautama*, Kṛpācārya
person|human|Kṛpī|Gautamī*, Śāradvatī
person|human|Aśvatthāman|Drauṇi, Droṇaputra, Droṇasūnu
person|deva|Kṛṣṇa@krishna|Vāsudeva, Keśava, Janārdana, Mādhava*, Hṛṣīkeśa, Govinda, Acyuta, Madhusūdana, Dāśārha*, Vārṣṇeya*, Yādava*, Śauri*, Devakīputra, Puruṣottama*, Śārṅgadhanvan, Cakrapāṇi, Upendra*, Gadāgraja|Kṛṣṇa:0.9,Mādhava:0.85,Vārṣṇeya:0.8
person|human|Balarāma|Baladeva, Saṃkarṣaṇa, Halāyudha, Halabhṛt, Rauhiṇeya, Rāma*, Lāṅgalin
person|human|Subhadrā|Bhadrā*, Vārṣṇeyī
person|human|Abhimanyu|Saubhadra, Ārjuni, Arjunātmaja
person|rakshasa|Ghaṭotkaca|Haiḍimba, Bhaimasena*, Haiḍimbi
person|rakshasa|Hiḍimbā|
person|rakshasa|Hiḍimba|
person|rakshasa|Baka|
person|human|Uttarā|Vairāṭī*, Matsyarājasutā
person|human|Parikṣit|Pārikṣita*, Abhimanyusuta
person|human|Janamejaya|Pārikṣita*, Bhārata*, Kurusattama*|Bhārata:0.1
person|rishi|Vaiśaṃpāyana|Vaiśampāyana
person|human|Ugraśravas|Sauti, Sūta*, Lomaharṣaṇi, Lomaharṣaṇaputra|Sūta:0.5
person|rishi|Śaunaka|Kulapati
person|human|Sañjaya|Saṃjaya, Gāvalgaṇi, Sūta*|Sūta:0.4
person|human|Drupada|Yajñasena, Pāñcāla*, Pārṣata*, Pāñcālarāja
person|human|Dhṛṣṭadyumna|Pārṣata*, Pāñcālya*, Drupadātmaja*, Pāñcālaputra*
person|human|Śikhaṇḍin|Śikhaṇḍinī, Pāñcālya*, Drupadātmaja*, Yājñaseni
person|human|Virāṭa|Matsyarāja, Matsya*
person|human|Uttara@uttara-vairati|Bhūmiñjaya, Vairāṭi*
person|human|Sudeṣṇā|Kekayī~
person|human|Kīcaka|Sūtaputra*
person|human|Śalya|Madrarāja, Madreśvara, Mādrādhipa
person|human|Jayadratha|Saindhava, Sindhurāja, Vārdhakṣatri
person|human|Bhagadatta|Prāgjyotiṣa
person|human|Śiśupāla|Caidya, Cedirāja
person|human|Jarāsaṃdha|Māgadha*, Bārhadratha
person|human|Bhūriśravas|Saumadatti
person|human|Somadatta|
person|human|Bāhlīka|
person|human|Kṛtavarman|Hārdikya, Bhoja*
person|human|Sātyaki|Yuyudhāna, Śaineya, Śini*, Mādhava*, Vārṣṇeya*, Dāśārha*
person|human|Ulūka|Kaitavya
person|human|Lakṣmaṇa Daurodhani@lakshmana-daurodhani|Daurodhani, Duryodhanasuta, Lakṣmaṇa*
person|human|Ekalavya|Naiṣādi*
person|human|Paraśurāma|Jāmadagnya, Bhārgava*, Rāma*, Paraśudhara
person|rishi|Jamadagni|Bhārgava*
person|rishi|Nārada|Devarṣi*
person|rishi|Mārkaṇḍeya|Bhārgava*
person|rishi|Lomaśa|
person|rishi|Durvāsas|Atreya*
person|rishi|Agastya|Kumbhayoni*
person|rishi|Vasiṣṭha|Āpava
person|rishi|Viśvāmitra|Kauśika*, Gādhija
person|rishi|Kaṇva|
person|human|Śakuntalā|
person|human|Duḥṣanta|Duṣyanta, Pauravya*
person|human|Bharata@bharata-dauhshanti|Dauḥṣanti, Sarvadamana
person|human|Yayāti|Nāhuṣa
person|human|Devayānī|
person|daitya|Śarmiṣṭhā|Vārṣaparvaṇī
person|rishi|Śukra|Uśanas, Kāvya!, Bhārgava*
person|rishi|Bṛhaspati|Āṅgirasa*
person|rishi|Kaca|
person|human|Nahuṣa|
person|human|Purūravas|Aila
person|apsaras|Urvaśī|
person|human|Nala|Naiṣadha, Nala!, Vāhuka
person|human|Damayantī|Vaidarbhī*, Bhaimī
person|human|Sāvitrī|
person|human|Satyavat|
person|human|Rāma@rama|Rāghava*, Dāśarathi, Kākutstha*, Rāma*|Rāma:0.4
person|human|Sītā|Vaidehī, Jānakī, Maithilī
person|rakshasa|Rāvaṇa|Daśagrīva, Paulastya*
person|vanara|Hanūmat|Hanumat, Māruti*, Vāyuputra*, Hanumān
person|vanara|Sugrīva|
person|human|Lakṣmaṇa@lakshmana|Saumitri, Lakṣmaṇa*
person|human|Daśaratha|
person|human|Kaikeyī|
person|rakshasa|Vibhīṣaṇa|Paulastya*
person|rakshasa|Kumbhakarṇa|
person|rakshasa|Indrajit|Rāvaṇi, Meghanāda
person|rakshasa|Mārīca|
person|vanara|Vālin|Vāli, Vālī
person|riksha|Jāmbavat|Jāmbavān, Ṛkṣarāja
person|deva|Indra|Śakra, Vāsava, Maghavan, Purandara, Devarāja*, Sahasrākṣa, Pākaśāsana, Śacīpati, Vajrin
person|deva|Agni|Pāvaka!, Hutāśana!, Vahni!, Vaiśvānara, Jātavedas, Agni!
person|deva|Yama|Vaivasvata*, Antaka, Dharmarāja*, Pretarāja, Yama!
person|deva|Dharma (deva)@dharma-deva|Dharma!|Dharma:0.1
person|deva|Vāyu|Pavana!, Mātariśvan, Anila!, Māruta!, Vāyu!
person|deva|Sūrya|Vivasvat, Ravi!, Bhāskara!, Savitṛ, Arka!, Divākara!, Āditya*, Sūrya!
person|deva|Varuṇa|Jaleśvara
person|deva|Kubera|Vaiśravaṇa, Dhanada, Dhaneśvara
person|deva|Śiva|Maheśvara, Mahādeva, Rudra, Śaṃkara, Hara!, Tryambaka, Paśupati, Śambhu, Īśāna, Śūlin, Nīlakaṇṭha, Bhava!, Śarva, Pinākin, Tripurāntaka, Śiva!
person|deva|Viṣṇu|Nārāyaṇa, Hari!, Puruṣottama*, Upendra*, Trivikrama
person|deva|Brahmā|Pitāmaha*, Prajāpati*, Svayambhū, Caturmukha, Lokapitāmaha
person|deva|Aśvins|Nāsatya, Aśvinau
person|naga|Takṣaka|
person|naga|Vāsuki|
person|naga|Śeṣa|Ananta
person|garuda|Garuḍa|Suparṇa, Vainateya
person|devi|Kadrū|
person|devi|Vinatā|
person|rishi|Āstīka|
person|rishi|Jaratkāru|
person|naga|Ulūpī|
person|human|Citrāṅgadā|
person|human|Babhruvāhana|
person|human|Pradyumna|Raukmiṇeya
person|human|Sāmba|Jāmbavatīsuta
person|human|Rukmiṇī|Vaidarbhī*
person|human|Satyabhāmā|
person|human|Devakī|
person|human|Vasudeva|Ānakadundubhi
person|human|Kaṃsa|
person|human|Kuntibhoja|
person|human|Adhiratha|Sūta*
person|human|Rādhā@radha-adhiratha|
person|human|Ambarīṣa|
person|asura|Maya|Mayāsura, Maya!
person|human|Kindama|
person|human|Uttaṅka|Utaṅka
person|rishi|Bharadvāja|
group|family|Pāṇḍavas|Pāṇḍava*, Pāṇḍuputrāḥ, Pārthāḥ, Kaunteyāḥ
group|family|Kauravas|Dhārtarāṣṭrāḥ, Kauravāḥ, Kuravaḥ
group|clan|Yādavas|Yādava*, Vṛṣṇayaḥ, Vṛṣṇi*, Andhaka*, Dāśārhāḥ
group|people|Pāñcālas|Pāñcāla*, Somakāḥ, Sṛñjayāḥ
group|people|Matsyas|Matsya*
group|army|Saṃśaptakas|Saṃśaptaka
lineage|vamsha|Kuru|Kuruvaṃśa, Kauravya*
lineage|vamsha|Ikṣvākuvaṃśa@ikshvaku|Ikṣvāku*, Aikṣvāka*
lineage|vamsha|Yadu|Yaduvaṃśa
place|city|Hastināpura|Hāstinapura, Gajasāhvaya, Nāgasāhvaya, Hāstina
place|city|Indraprastha|Khāṇḍavaprastha
place|battlefield|Kurukṣetra|Samantapañcaka, Dharmakṣetra
place|city|Dvārakā|Dvāravatī
place|city|Mathurā|
place|kingdom|Pāñcāla@panchala-kingdom|Pāñcāla*
place|city|Kāmpilya|
place|kingdom|Matsya@matsya-kingdom|Matsya*, Virāṭanagara
place|city|Upaplavya|
place|city|Kāśī|Vārāṇasī
place|kingdom|Magadha|Māgadha*, Girivraja
place|kingdom|Gandhāra|
place|kingdom|Madra|
place|kingdom|Sindhu|Sindhu*
place|kingdom|Aṅga|
place|kingdom|Kaliṅga|
place|forest|Khāṇḍava|Khāṇḍavavana
place|forest|Kāmyaka|
place|forest|Dvaitavana|
place|forest|Naimiṣa|Naimiṣāraṇya
place|river|Yamunā|Kālindī
place|river|Sarasvatī|
person|devi|Sarasvatī Devī@sarasvati-devi|Vāgdevī
place|mountain|Himavat|Himālaya, Himācala
place|mountain|Meru|Sumeru
place|mountain|Gandhamādana|
place|mountain|Kailāsa|
place|tirtha|Prabhāsa|
place|city|Vāraṇāvata|
place|city|Ekacakrā|
place|city|Takṣaśilā|
place|city|Laṅkā@lanka|
place|city|Ayodhyā|
place|city|Mithilā|
place|forest|Daṇḍaka|Daṇḍakāraṇya
place|city|Kiṣkindhā|
object|bow|Gāṇḍīva|Gāṇḍiva
object|conch|Pāñcajanya|
object|conch|Devadatta@devadatta-conch|
object|weapon|Sudarśana|Sudarśanacakra
object|astra|Pāśupata|Pāśupatāstra
object|astra|Brahmaśiras|Brahmaśirāstra
object|astra|Brahmāstra|
object|astra|Nārāyaṇāstra|
object|garment|Kavaca|Kavacakuṇḍala
concept|dharma|Dharma@dharma|
concept|dharma|Kṣatradharma|
concept|polity|Rājadharma|
concept|dharma|Āpaddharma|
concept|ethics|Ahiṃsā|
concept|ethics|Satya|
concept|soteriology|Mokṣa|
concept|metaphysics|Karman|Karma
concept|ritual|Yajña|
concept|cosmology|Kāla|
concept|metaphysics|Daiva|
"""

RAM = r"""
person|human|Rāma|Rāghava*, Dāśarathi, Kākutstha*, Raghunandana*, Raghuvara, Raghupati, Kausalyānandana, Kausalyāsuta, Rāma*|Rāghava:0.8,Kākutstha:0.75
person|human|Sītā|Vaidehī, Jānakī, Maithilī, Janakātmajā, Videhajā, Bhūmijā~
person|human|Lakṣmaṇa|Saumitri*, Rāghava*, Kākutstha*, Sumitrānandana*|Saumitri:0.95,Rāghava:0.15,Kākutstha:0.25
person|human|Bharata|Kaikeyīsuta, Kaikeyīputra, Rāghava*, Kaikeya*|Rāghava:0.05
person|human|Śatrughna|Saumitri*, Sumitrānandana*|Saumitri:0.05
person|human|Daśaratha|Aja-putra~, Rāghava*, Aikṣvāka*, Kosalendra*
person|human|Kausalyā|
person|human|Kaikeyī|Kekayī, Kaikeya*
person|human|Sumitrā|
person|human|Mantharā|Kubjā
person|rishi|Vasiṣṭha|
person|rishi|Viśvāmitra|Kauśika*, Gādhija, Gādhinandana
person|human|Janaka|Videharāja, Maithila*, Vaideha*
person|human|Ūrmilā|
person|human|Māṇḍavī|
person|human|Śrutakīrti|
person|human|Sumantra|Sūta*
person|human|Guha|Niṣādarāja, Naiṣāda*
person|rishi|Bharadvāja|
person|rishi|Atri|
person|rishi|Anasūyā|
person|rishi|Agastya|Kumbhayoni
person|rishi|Śarabhaṅga|
person|rishi|Sutīkṣṇa|
person|bird|Jaṭāyus|Jaṭāyu, Gṛdhrarāja*
person|bird|Sampāti|Gṛdhrarāja*
person|rakshasa|Śūrpaṇakhā|
person|rakshasa|Khara|
person|rakshasa|Dūṣaṇa|
person|rakshasa|Triśiras|
person|rakshasa|Mārīca|
person|rakshasa|Subāhu|
person|rakshasa|Tāṭakā|Tāḍakā
person|human|Ahalyā|
person|rishi|Gautama|
person|rakshasa|Rāvaṇa|Daśagrīva, Daśānana, Daśakaṇṭha, Daśāsya, Laṅkeśvara*, Rākṣasendra*, Paulastya*, Rākṣasādhipa*, Rākṣaseśvara*|Rākṣasendra:0.8
person|rakshasa|Kumbhakarṇa|
person|rakshasa|Vibhīṣaṇa|Paulastya*, Rākṣasendra*
person|rakshasa|Indrajit|Meghanāda, Rāvaṇi, Śakrajit
person|rakshasa|Mandodarī|
person|rakshasa|Prahasta|
person|rakshasa|Akṣa|Akṣakumāra
person|rakshasa|Atikāya|
person|rakshasa|Kabandha|Danu*
person|human|Śabarī|Śramaṇī
person|vanara|Vālin|Vāli, Vālī, Vānarendra*, Harīśvara*
person|vanara|Sugrīva|Vānarendra*, Harīśvara*, Kapirāja*, Plavagādhipa*, Sūryaputra~|Vānarendra:0.6
person|vanara|Tārā|Tārā!
person|vanara|Aṅgada|Vāliputra, Vālisuta, Aṅgada!
person|vanara|Hanūmat|Hanumat, Hanumān, Māruti*, Āñjaneya, Vāyuputra*, Pavanātmaja, Anilātmaja, Vāyusuta, Mārutātmaja
person|riksha|Jāmbavat|Jāmbavān, Ṛkṣarāja
person|vanara|Nala@nala-vanara|Nala!
person|vanara|Nīla|Nīla!
person|vanara|Suṣeṇa|
person|vanara|Kesarin|
person|vanara|Añjanā|
person|rakshasa|Trijaṭā|
person|rakshasa|Saramā|
person|human|Lava|
person|human|Kuśa|
person|rishi|Vālmīki|Prācetasa
person|rishi|Nārada|Devarṣi*
person|deva|Brahmā|Pitāmaha*, Prajāpati*, Svayambhū, Caturmukha
person|deva|Indra|Śakra, Vāsava, Maghavan, Purandara, Devarāja*, Sahasrākṣa, Pākaśāsana, Śacīpati
person|deva|Śiva|Maheśvara, Mahādeva, Rudra, Śaṃkara, Hara!, Tryambaka, Paśupati, Śiva!
person|deva|Viṣṇu|Nārāyaṇa, Hari!, Upendra
person|deva|Agni|Pāvaka!, Hutāśana!, Vahni!, Agni!
person|deva|Varuṇa|
person|deva|Kubera|Vaiśravaṇa, Dhanada
person|deva|Vāyu|Pavana!, Māruta!, Anila!, Vāyu!
person|deva|Sūrya|Āditya*, Bhāskara!, Ravi!, Sūrya!
person|deva|Samudra|Sāgara, Varuṇālaya
person|garuda|Garuḍa|Vainateya, Suparṇa
person|human|Paraśurāma|Jāmadagnya, Bhārgava*, Rāma*|Rāma:0.05
person|human|Śambūka|
person|human|Bhagīratha|
person|human|Sagara|
person|human|Raghu|
person|human|Aja|
person|human|Ikṣvāku@ikshvaku-king|Ikṣvāku*
person|human|Aśvapati|Kekayarāja
person|human|Yudhājit|
person|rishi|Ṛśyaśṛṅga|
person|human|Śāntā|
person|rakshasa|Viśravas|Viśravā
person|rakshasa|Sumālin|
person|rakshasa|Mālyavat|
person|rakshasa|Kālanemi|
person|rakshasa|Virādha|
group|people|Vānaras|Vānarāḥ, Plavaṅgamāḥ, Kapayaḥ
group|people|Rākṣasas|Rākṣasāḥ, Yātudhānāḥ, Niśācarāḥ
lineage|vamsha|Ikṣvākuvaṃśa@ikshvaku|Ikṣvāku*, Aikṣvāka*
lineage|vamsha|Raghuvaṃśa@raghu-lineage|
place|city|Ayodhyā|
place|kingdom|Kosala|
place|city|Mithilā|
place|kingdom|Videha|
place|mountain|Citrakūṭa|
place|forest|Daṇḍaka|Daṇḍakāraṇya
place|ashrama|Pañcavaṭī|
place|region|Janasthāna|
place|city|Kiṣkindhā|
place|lake|Pampā|
place|mountain|Ṛśyamūka|
place|city|Laṅkā|
place|forest|Aśokavanikā|Aśokavana
place|mountain|Mahendra|
place|river|Sarayū|
place|river|Gaṅgā|Bhāgīrathī, Jāhnavī
place|river|Yamunā|
place|river|Godāvarī|
place|tirtha|Prayāga|
place|city|Śṛṅgaverapura|
place|city|Nandigrāma|
place|mountain|Malaya|
place|mountain|Kailāsa|
place|ocean|Setu|Nalasetu
object|bow|Śaiva Dhanus@shiva-bow|Haradhanus, Pināka*
object|vessel|Puṣpaka|Puṣpakavimāna
object|jewel|Cūḍāmaṇi|
object|jewel|Aṅgulīyaka|
object|astra|Brahmāstra|
concept|dharma|Dharma@dharma|
concept|ethics|Satya|
concept|dharma|Rājadharma|
"""


def parse_seed(text: str, pack: str) -> list[dict]:
    from ..translit import slugify

    out: list[dict] = []
    seen: set[str] = set()
    for raw in text.strip().splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split("|")
        kind, cls, label = parts[0], parts[1], parts[2]
        aliases_s = parts[3] if len(parts) > 3 else ""
        priors_s = parts[4] if len(parts) > 4 else ""
        if "@" in label:
            label, slug = label.split("@", 1)
        else:
            slug = slugify(label)
        if slug == "unused":
            continue
        eid = f"{pack}:{kind}/{slug}"
        if eid in seen:
            continue
        seen.add(eid)
        priors = {}
        for kv in filter(None, (x.strip() for x in priors_s.split(","))):
            k, v = kv.rsplit(":", 1)
            priors[k.strip()] = float(v)
        aliases = []
        for a in filter(None, (x.strip() for x in aliases_s.split(","))):
            flags = set()
            while a and a[-1] in "*!~":
                flags.add(a[-1])
                a = a[:-1]
            rec = {"a": a, "t": "epithet"}
            if "*" in flags or "!" in flags:
                rec["ambiguous"] = True
            if "!" in flags:
                rec["note"] = "common-word"
            if "~" in flags:
                rec["tradition"] = "later"
            if a in priors:
                rec["w"] = priors[a]
            aliases.append(rec)
        out.append({"id": eid, "label": label, "kind": kind, "class": cls, "aliases": aliases})
    return out
