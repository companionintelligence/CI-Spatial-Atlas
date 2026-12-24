/** Factual notes for the bundled vacation. Keep the fictional narration,
 * personal memories and external source links separate. */
export interface SamplePlaceContext {
  title: string;
  description: string;
  source: string;
  url: string;
  scope: 'city' | 'landmark';
}

type Entry = Omit<SamplePlaceContext, 'scope'>;

// The New York chapter has a specific entry for each scene.
const chapters: Partial<Record<number, Entry>> = {
  1: {
    title: 'San Francisco',
    description: 'The Golden Gate is the narrow passage between the Pacific and San Francisco Bay. The bridge took its name from that stretch of water.',
    source: 'Golden Gate Bridge District',
    url: 'https://www.goldengate.org/faq/',
  },
  3: {
    title: 'Reykjavík',
    description: 'Water drawn from geothermal wells heats Reykjavík’s public pools and the hot tubs beside the outdoor swim lanes.',
    source: 'Visit Reykjavík',
    url: 'https://visitreykjavik.is/see-and-do/activities/geothermal-pools-spas',
  },
  4: {
    title: 'London',
    description: 'Follow the bends of the Thames through central London. The London Eye stands upstream from Tower Bridge and the Tower of London.',
    source: 'Visit London',
    url: 'https://www.visitlondon.com/things-to-do/london-areas/river-thames/thames-river-and-waterways',
  },
  5: {
    title: 'Paris',
    description: 'Centuries of Paris line the Seine. The river links the island of Notre-Dame to the Louvre and, farther downstream, the Eiffel Tower.',
    source: 'UNESCO',
    url: 'https://whc.unesco.org/en/list/600/',
  },
  6: {
    title: 'Lisbon',
    description: 'The number 15 tram runs from Praça da Figueira to Belém. Its route follows Lisbon’s waterfront west from the city center.',
    source: 'Visit Lisboa',
    url: 'https://www.visitlisboa.com/en/places/no-15-tram',
  },
  7: {
    title: 'Accra',
    description: 'Fishing shaped the old Ga Mashie neighborhoods on Accra’s Atlantic shore. The lighthouse and trading houses mark the old port.',
    source: 'UNESCO',
    url: 'https://whc.unesco.org/document/6856#page=48',
  },
  8: {
    title: 'Istanbul',
    description: 'Istanbul sits on the Bosphorus between the Balkans and Anatolia. The city served as the capital of both the Eastern Roman and Ottoman empires.',
    source: 'UNESCO',
    url: 'https://whc.unesco.org/en/list/356',
  },
  9: {
    title: 'Cairo',
    description: 'The historic core of Cairo dates to the tenth century. Mosques and madrasas trace the growth of a city that flourished in the 1300s.',
    source: 'UNESCO',
    url: 'https://whc.unesco.org/en/list/89',
  },
  10: {
    title: 'Dubai',
    description: 'An abra is a small passenger boat. These boats cross Dubai Creek between the market districts of Deira and Bur Dubai.',
    source: 'Visit Dubai',
    url: 'https://www.visitdubai.com/en/places-to-visit/abra-creek-crossing',
  },
  11: {
    title: 'Mumbai',
    description: 'Mumbai began as seven islands. Engineers gradually filled the channels between them, reshaping the shoreline of the city then known as Bombay.',
    source: 'Mumbai City District',
    url: 'https://mumbaicity.gov.in/en/about-district/',
  },
  12: {
    title: 'Bangkok',
    description: 'A city pillar marked the center of the new capital in 1782. Its shrine still stands in Bangkok’s old Rattanakosin district.',
    source: 'Tourism Authority of Thailand',
    url: 'https://www.tourismthailand.org/attraction/bangkok-city-pillar-shrine',
  },
  13: {
    title: 'Singapore',
    description: 'The outline of Marina Bay took decades to draw. Singapore began reclaiming land here in 1971 and completed the present shoreline in 1994.',
    source: 'Urban Redevelopment Authority',
    url: 'https://www.ura.gov.sg/land-planning/shaping-our-city/marina-bay/',
  },
  14: {
    title: 'Hong Kong',
    description: 'Green and white Star Ferries have crossed Victoria Harbour for more than a century. The routes link Tsim Sha Tsui with Central and Wan Chai.',
    source: 'Hong Kong Tourism Board',
    url: 'https://www.discoverhongkong.com/eng/place-to-go/travel.guide-star-ferry-pier.html',
  },
  15: {
    title: 'Kyoto',
    description: 'Kyoto became Japan’s imperial capital in 794. Its temples and gardens preserve centuries of experimentation with wooden buildings and landscape design.',
    source: 'UNESCO',
    url: 'https://whc.unesco.org/en/list/688/',
  },
  16: {
    title: 'Tokyo',
    description: 'Tokyo was once Edo. In 1868 the city acquired its new name and became Japan’s capital, bringing the long Edo period to a close.',
    source: 'GO TOKYO',
    url: 'https://www.gotokyo.org/en/see-and-do/history/index.html',
  },
  17: {
    title: 'Sydney',
    description: 'Ferries leave Circular Quay between the Harbour Bridge and the Opera House. The water routes extend to Taronga Zoo and Manly.',
    source: 'Destination NSW',
    url: 'https://www.sydney.com/destinations/sydney/sydney-city/sydney-harbour',
  },
  18: {
    title: 'Auckland',
    description: 'Auckland’s Māori name is Tāmaki Makaurau. More than fifty volcanic cones rise across the region between its harbors.',
    source: 'Discover Auckland',
    url: 'https://www.aucklandnz.com/getmedia/e544a066-73d3-4d7e-9dde-348a814f101d/Whats-New-Auckland-June-2026-V3.pdf#page=48',
  },
  19: {
    title: 'Honolulu',
    description: 'Two eras of government meet in downtown Honolulu. ʻIolani Palace and the Hawaiʻi State Capitol stand near each other.',
    source: 'Hawaiʻi Tourism Authority',
    url: 'https://www.gohawaii.com/islands/oahu/regions/honolulu/downtown-honolulu',
  },
  20: {
    title: 'San Francisco',
    description: 'Look east from Alamo Square. A row of Victorian houses frames the towers of downtown, bringing two eras of San Francisco into one view.',
    source: 'San Francisco Travel',
    url: 'https://www.sftravel.com/things-to-do/attractions/iconic-sf/painted-ladies',
  },
};

const stops: Partial<Record<number, Entry>> = {
  1: {
    title: 'Golden Gate Bridge',
    description: 'The bridge’s International Orange paint helps it stand out in fog. Its 4,200-foot main span set a world record when it opened in 1937.',
    source: 'Golden Gate Bridge District',
    url: 'https://www.goldengate.org/faq/',
  },
  8: {
    title: 'Powell–Hyde cable car',
    description: 'The narrow slot between the rails hides a moving cable. The operator lowers a grip through the slot to catch the cable and pull the car uphill.',
    source: 'Cable Car Museum',
    url: 'https://www.cablecarmuseum.org/below-the-streets.html',
  },
  11: {
    title: 'Coit Tower',
    description: 'Telegraph Hill gained its white tower in 1933. A year later artists painted murals inside the base under a federal public art program.',
    source: 'San Francisco Recreation and Parks',
    url: 'https://sfrecpark.org/facilities/facility/details/Coit-Tower-290/',
  },
  13: {
    title: 'Ferry Building',
    description: 'The clock tower marks the foot of Market Street. When the building opened in 1898, many travelers first saw San Francisco from a ferry deck.',
    source: 'Ferry Building Marketplace',
    url: 'https://www.ferrybuildingmarketplace.com/about/',
  },
  16: {
    title: 'John F. Kennedy International Airport',
    description: 'Construction began on the old Idlewild Golf Course in Queens in 1942. The first commercial flights arrived six years later.',
    source: 'Port Authority of NY & NJ',
    url: 'https://www.panynj.gov/content/dam/airports/statistics/statistics-general-info/annual-atr/ATR_2024.pdf#page=7',
  },
  17: {
    title: 'Penn Station',
    description: 'The trains at Penn Station also serve Moynihan Train Hall. Across Eighth Avenue, a former post office now forms a second entrance to the station.',
    source: 'Amtrak',
    url: 'https://www.amtrak.com/content/dam/projects/dotcom/english/public/documents/corporate/for-moynihan-faqs.pdf#page=1',
  },
  18: {
    title: 'Empire State Building',
    description: 'The 102-story tower on Fifth Avenue opened in 1931. It held the world height record for four decades.',
    source: 'Empire State Building',
    url: 'https://www.esbnyc.com/about/history',
  },
  19: {
    title: 'Grand Central Terminal',
    description: 'In the Whispering Gallery, tiled arches carry quiet voices between opposite corners. The clock above the information booth is a favorite meeting place.',
    source: 'Grand Central Terminal',
    url: 'https://grandcentralterminal.com/what-to-see/',
  },
  20: {
    title: 'New York Public Library',
    description: 'Patience and Fortitude guard the Fifth Avenue entrance. The Piccirilli brothers carved the lions from pink Tennessee marble in 1911.',
    source: 'New York Public Library',
    url: 'https://shop.nypl.org/collections/nypl-stuff/products/library-lion-fortitude-sculpture',
  },
  21: {
    title: 'Times Square',
    description: 'New Yorkers celebrated New Year’s Eve here in 1904. The first ball dropped three years later, starting the countdown tradition.',
    source: 'Times Square Alliance',
    url: 'https://www.timessquarenyc.org/nye/nye-history-times-square-ball',
  },
  22: {
    title: 'Museum of Modern Art',
    description: 'MoMA opened in 1929. Its first director, Alfred Barr, wanted a museum that helped people understand the art of their own time.',
    source: 'MoMA',
    url: 'https://www.moma.org/about/mission-statement/',
  },
  23: {
    title: 'Central Park',
    description: 'At the southeast corner of the park, the stone arch of Gapstow Bridge spans the Pond. The skyline rises just beyond the trees.',
    source: 'Central Park Conservancy',
    url: 'https://www.centralparknyc.org/locations/gapstow-bridge',
  },
  24: {
    title: 'DUMBO',
    description: 'The name stands for Down Under the Manhattan Bridge Overpass. Artists moving into old industrial buildings helped give this part of Brooklyn its name.',
    source: 'NYC Landmarks Preservation Commission',
    url: 'https://s-media.nyc.gov/agencies/lpc/lp/2279.pdf#page=11',
  },
  25: {
    title: 'Brooklyn Bridge',
    description: 'The promenade crosses the East River from Brooklyn Heights to Lower Manhattan. When the bridge opened in 1883, its suspension span was the longest in the world.',
    source: 'NYC Department of Transportation',
    url: 'https://www.nyc.gov/html/dot/html/infrastructure/brooklyn-bridge.shtml',
  },
  26: {
    title: 'City Hall Park',
    description: 'Before the city built its government offices here, New Yorkers used this land as a pasture and a public common. It later held a jail and an almshouse.',
    source: 'NYC Parks',
    url: 'https://nycgovparks.org/about/history/before-they-were-parks/manhattan',
  },
  27: {
    title: 'Trinity Church',
    description: 'Trinity’s ringers play a set of twelve bells cast in 2006, plus one added a decade later. The deepest bell weighs more than a ton.',
    source: 'Trinity Ringers',
    url: 'https://trinityringers.org/About/Bells',
  },
  28: {
    title: 'The Battery',
    description: 'This 25-acre park occupies the southern tip of Manhattan. Its gardens surround Castle Clinton and the SeaGlass Carousel.',
    source: 'The Battery Conservancy',
    url: 'https://www.thebattery.org/faq/',
  },
  29: {
    title: 'South Street Seaport',
    description: 'The sailing ship Wavertree dates to 1885. Now the museum’s flagship at Pier 16, it once carried cargo across the oceans.',
    source: 'South Street Seaport Museum',
    url: 'https://southstreetseaportmuseum.org/street-of-ships-exhibition/',
  },
  30: {
    title: 'JFK AirTrain',
    description: 'The AirTrain links the airport terminals with transit stations at Jamaica and Howard Beach, where the city’s rail network takes over.',
    source: 'JFK Airport',
    url: 'https://www.jfkairport.com/transportation/airtrain',
  },
  33: {
    title: 'Hallgrímskirkja',
    description: 'The tower holds three large church bells and a separate carillon of 29 smaller bells. It is one of three churches in the capital that sound the time.',
    source: 'Hallgrímskirkja',
    url: 'https://www.hallgrimskirkja.is/en-gb/kirkjuklukkur',
  },
  34: {
    title: 'Reykjavík city center',
    description: 'The bright color continues down the walls of many houses in central Reykjavík. Look closely for the ridges of painted corrugated iron.',
    source: 'Visit Reykjavík',
    url: 'https://visitreykjavik.is/reykjavik-city-center-guide',
  },
  37: {
    title: 'Tjörnin',
    description: 'Scientists have counted birds on this city pond for decades. The common merganser is one of the diving ducks that visit its waters.',
    source: 'City of Reykjavík',
    url: 'https://reykjavik.is/en/news/2026/unusually-large-number-common-mergansers-spotted-tjornin',
  },
  51: {
    title: 'London Eye',
    description: 'Each of the 32 glass capsules stands for a London borough. A slow circuit above the Thames takes about half an hour.',
    source: 'London Eye',
    url: 'https://www.londoneye.com/',
  },
  55: {
    title: 'St Paul’s Cathedral',
    description: 'The Great Fire destroyed the previous cathedral. Christopher Wren’s design gave London a new landmark as the dome rose above the City.',
    source: 'St Paul’s Cathedral',
    url: 'https://www.stpauls.co.uk/our-timeline',
  },
  57: {
    title: 'Tower Bridge',
    description: 'Coal fires once supplied steam to power the machinery that raised the two halves of the bridge. Electric pumps now do that work.',
    source: 'Tower Bridge',
    url: 'https://www.towerbridge.org.uk/stories/how-did-the-engine-rooms-work',
  },
  65: {
    title: 'Notre-Dame de Paris',
    description: 'The cathedral’s largest bell, Emmanuel, hangs in the south tower. A second deep-voiced bell named Marie shares the tower.',
    source: 'Notre-Dame de Paris',
    url: 'https://www.notredamedeparis.fr/en/understand/architecture/the-bells/',
  },
  70: {
    title: 'Arc de Triomphe',
    description: 'Twelve avenues spread from the arch like the points of a star. From above, follow the Champs-Élysées southeast toward the center of Paris.',
    source: 'Paris je t’aime',
    url: 'https://parisjetaime.com/eng/transport/place-charles-de-gaulle-p1968',
  },
  72: {
    title: 'Eiffel Tower',
    description: 'Builders assembled the ironwork for the 1889 World’s Fair using some 2.5 million rivets. The work took just over two years.',
    source: 'Eiffel Tower',
    url: 'https://www.toureiffel.paris/en/the-monument/history',
  },
  80: {
    title: 'Lisbon Cathedral',
    description: 'The Sé is Lisbon’s oldest church, with more than eight centuries of history. It houses relics of Saint Vincent, a patron of the city.',
    source: 'Visit Lisboa',
    url: 'https://www.visitlisboa.com/en/places/se-catedral-cathedral',
  },
  88: {
    title: 'Monument to the Discoveries',
    description: 'A compass rose 50 meters across fills the square in front of the monument. A world map sits at its center, surrounded by a mermaid and a mythical fish.',
    source: 'Padrão dos Descobrimentos',
    url: 'https://padraodosdescobrimentos.pt/en/compass-rose/',
  },
  89: {
    title: 'Belém Tower',
    description: 'Francisco de Arruda designed this early sixteenth-century tower on the Tagus to help defend the approach to Lisbon’s harbor.',
    source: 'UNESCO',
    url: 'https://whc.unesco.org/en/list/263/',
  },
  93: {
    title: 'Jamestown Lighthouse',
    description: 'Look for a white tower with red bands on the coast along Atta Mills High Street. The stripes help distinguish the Jamestown landmark from the surrounding buildings.',
    source: 'Heritage and Cultural Society of Africa',
    url: 'https://artsandculture.google.com/asset/jamestown-lighthouse-hacsa-foundation/aAGM_yKKcyGJMA?hl=en',
  },
  98: {
    title: 'Kwame Nkrumah Memorial Park',
    description: 'The gardens surround a mausoleum and museum dedicated to Kwame Nkrumah, Ghana’s first president. The museum follows his role in independence.',
    source: 'Kwame Nkrumah Memorial Park',
    url: 'https://knmp.gov.gh/faqs/',
  },
  100: {
    title: 'Black Star Square',
    description: 'Black Star Square also goes by the name Independence Square. It is the setting for Accra’s Independence Day parade.',
    source: 'Ghana Tourism Authority',
    url: 'https://visitghana.com/independence-square/',
  },
  107: {
    title: 'Blue Mosque',
    description: 'Six minarets mark the Sultan Ahmed Mosque on the skyline. The blue İznik tiles inside gave the building its familiar nickname.',
    source: 'GoTürkiye',
    url: 'https://goturkiye.com/istanbul/blue-mosque',
  },
  108: {
    title: 'Hagia Sophia',
    description: 'The Byzantine emperor Justinian dedicated Hagia Sophia in 537. Light around the base of the dome makes it appear to float above the interior.',
    source: 'Smarthistory',
    url: 'https://smarthistory.org/hagia-sophia-istanbul/',
  },
  111: {
    title: 'Topkapı Palace',
    description: 'The Ottoman sultans lived on a peninsula with views in three directions, over the Golden Horn, the Bosphorus and the Sea of Marmara.',
    source: 'GoTürkiye',
    url: 'https://goturkiye.com/tr/istanbul/topkapi-sarayi',
  },
  114: {
    title: 'Galata Bridge',
    description: 'Anglers line the rail where the Golden Horn meets the Bosphorus. Their fishing lines drop from the bridge into the current below.',
    source: 'AFP via Daily Sabah',
    url: 'https://www.dailysabah.com/istanbul/2017/11/29/istanbul-anglers-keep-up-tradition-despite-stocks-alarm/amp',
  },
  123: {
    title: 'Egyptian Museum',
    description: 'Construction began in 1897 on a building designed specifically for the antiquities collection. The museum opened in Cairo five years later.',
    source: 'Egyptian Ministry of Tourism and Antiquities',
    url: 'https://egymonuments.gov.eg/subportals-group/the-egyptian-museum/the-egyptian-museum-our-story/',
  },
  126: {
    title: 'Great Pyramid of Giza',
    description: 'King Khufu’s tomb originally rose 146.5 meters above the Giza plateau. It remained the world’s tallest structure for thousands of years.',
    source: 'Egyptian Ministry of Tourism and Antiquities',
    url: 'https://egymonuments.gov.eg/monuments/the-great-pyramid/',
  },
  129: {
    title: 'Great Sphinx of Giza',
    description: 'The reclining lion has a human head. In ancient Egyptian sculpture this combination conveyed the strength of a king.',
    source: 'Egyptian Ministry of Tourism and Antiquities',
    url: 'https://egymonuments.gov.eg/monuments/the-great-sphinx/',
  },
  137: {
    title: 'Burj Khalifa',
    description: 'The 828-meter tower takes its shape from a flower. From above, three wings extend from a central core like petals.',
    source: 'Visit Dubai',
    url: 'https://www.visitdubai.com/en/places-to-visit/burj-khalifa',
  },
  141: {
    title: 'Dubai Creek',
    description: 'One traditional abra route connects two markets. The small boats leave near the Spice Souk in Deira and land beside Bur Dubai’s textile district.',
    source: 'Visit Dubai',
    url: 'https://www.visitdubai.com/en/places-to-visit/abra-creek-crossing',
  },
  147: {
    title: 'Dubai Marina',
    description: 'A seven-kilometer walking route follows both sides of the marina. The path at the water’s edge is known locally as Marina Walk.',
    source: 'Visit Dubai',
    url: 'https://www.visitdubai.com/explore-dubai/dubai-neighbourhoods/dubai-marina',
  },
  153: {
    title: 'Taj Mahal Palace',
    description: 'The hotel opened on Mumbai’s waterfront in 1903, almost two decades before the nearby Gateway of India.',
    source: 'Taj Hotels',
    url: 'https://assets.tajhotels.com/en-in/hotels/taj-mahal-palace-mumbai/documents/taj-mahal-palace-mumbai-factsheet.pdf#page=2',
  },
  156: {
    title: 'Chhatrapati Shivaji Terminus',
    description: 'The station once bore the name Victoria Terminus. Its architecture combines Victorian Gothic details with forms drawn from Indian building traditions.',
    source: 'UNESCO',
    url: 'https://whc.unesco.org/en/list/945/',
  },
  168: {
    title: 'Lumphini Park',
    description: 'The park takes its name from Lumbini, the birthplace of the Buddha in Nepal. Swan-shaped pedal boats cross the lake in central Bangkok.',
    source: 'Lonely Planet',
    url: 'https://www.lonelyplanet.com/points-of-interest/lumphini-park/1244014',
  },
  170: {
    title: 'Grand Palace',
    description: 'In 1782 the new capital took shape beside the Chao Phraya. The palace complex brought royal residences, throne halls, offices and a temple together.',
    source: 'Grand Palace',
    url: 'https://www.royalgrandpalace.th/en/discover/history',
  },
  173: {
    title: 'Wat Arun',
    description: 'Look for pieces of colored Chinese porcelain on the towers of the Temple of Dawn. The tallest rises above the Chao Phraya River.',
    source: 'Tourism Authority of Thailand',
    url: 'https://www.tourismthailand.org/Promotions/65/wat-arun-or-temple-of-dawn-is-located-along-with-chao-phraya-river',
  },
  185: {
    title: 'Merlion Park',
    description: 'The Merlion’s fish body recalls Singapore’s beginnings as a fishing settlement. Its lion head refers to Singapura, the Lion City.',
    source: 'Singapore Tourism Board',
    url: 'https://www.visitsingapore.com/see-do-singapore/recreation-leisure/viewpoints/merlion-park/',
  },
  188: {
    title: 'Marina Bay',
    description: 'The waterfront promenade skirts Marina Bay, linking views of the skyline with landmarks such as the Singapore Flyer observation wheel.',
    source: 'Singapore Tourism Board',
    url: 'https://www.visitsingapore.com/neighbourhood/featured-neighbourhood/marina-bay/',
  },
  189: {
    title: 'Supertree Grove',
    description: 'The Supertrees are vertical gardens. Their planted frames vary in height from 25 to 50 meters, creating a canopy above the paths.',
    source: 'Gardens by the Bay',
    url: 'https://www.gardensbythebay.com.sg/en/plan-your-visit/itinerary-planner/SDW-GBTB-design-trail.html',
  },
  199: {
    title: 'Star Ferry',
    description: 'As early as 1888, a local newspaper described ferries shuttling between the island and Tsim Sha Tsui. Back then a crossing could take an hour.',
    source: 'Star Ferry',
    url: 'https://www.starferry.com.hk/en/theCompany',
  },
  204: {
    title: 'Victoria Peak',
    description: 'The Peak Tram opened in 1888. Steam boilers once powered the climb, while a computer-controlled electric drive now moves the cars.',
    source: 'The Peak Tram',
    url: 'https://www.thepeak.com.hk/en/heritage/history-of-the-peak-tram',
  },
  206: {
    title: 'Tian Tan Buddha',
    description: 'A staircase of 268 steps leads up to the bronze Buddha on Lantau Island. The seated figure and its base together stand 34 meters tall.',
    source: 'Hong Kong Tourism Board',
    url: 'https://www.discoverhongkong.com/eng/place-to-go/travel.guide-the-big-buddha.html',
  },
  214: {
    title: 'Fushimi Inari Taisha',
    description: 'The route to the inner shrine passes through closely spaced torii gates. This part of the walk takes its name, Senbon Torii, from a thousand gates.',
    source: 'Japan National Tourism Organization',
    url: 'https://www.japan.travel/en/spot/1128/',
  },
  216: {
    title: 'Kiyomizu-dera',
    description: 'The wooden stage projects from the main hall over the hillside. From its edge, the view opens across Kyoto.',
    source: 'Kiyomizu-dera',
    url: 'https://www.kiyomizudera.or.jp/en/learn/',
  },
  223: {
    title: 'Kinkaku-ji',
    description: 'Gold leaf covers the upper two levels of the pavilion. At the peak of the roof sits a mythical bird called a fenghuang.',
    source: 'Kyoto City',
    url: 'https://ja.kyoto.travel/komafuda/show.php?id=2251&lang=en',
  },
  229: {
    title: 'Tokyo Tower',
    description: 'Tokyo Tower rises 333 meters above the city. Its observation decks offer a view back across the same skyline that the tower lights up each night.',
    source: 'Tokyo Tower',
    url: 'https://www.tokyotower.co.jp/',
  },
  230: {
    title: 'Sensō-ji',
    description: 'According to local tradition, fishermen found a statue of Kannon in the Sumida River in 628. The temple grew around that image.',
    source: 'Japan National Tourism Organization',
    url: 'https://www.japan.travel/en/spot/1691/',
  },
  236: {
    title: 'Shibuya Crossing',
    description: 'More than a thousand people can cross this intersection together. Pedestrians fan out from several corners when the traffic lights change.',
    source: 'GO TOKYO',
    url: 'https://www.gotokyo.org/en/spot/78/index.html',
  },
  243: {
    title: 'Sydney Opera House',
    description: 'Jørn Utzon and his team found a common geometry for the different roof shells. Each could be cut from the surface of the same sphere.',
    source: 'Sydney Opera House',
    url: 'https://www.sydneyoperahouse.com/our-story/the-spherical-solution',
  },
  247: {
    title: 'Sydney Harbour Bridge',
    description: 'Workers drove six million rivets by hand to assemble the steel bridge. It opened in 1932 after eight years of construction.',
    source: 'Destination NSW',
    url: 'https://www.sydney.com/destinations/sydney/sydney-city/sydney-harbour/sydney-harbour-bridge',
  },
  251: {
    title: 'Bondi Beach',
    description: 'Bondi is a National Surfing Reserve. A coastal footpath leads from the beach toward Coogee, tracing the cliffs and bays to the south.',
    source: 'Destination NSW',
    url: 'https://www.sydney.com/things-to-do/nature-and-parks/walks/bondi-to-coogee-coastal-walk',
  },
  257: {
    title: 'Auckland Ferry Building',
    description: 'The Harbour Board built this waterfront landmark between 1909 and 1912 as a hub for Auckland’s ferry routes.',
    source: 'Heritage New Zealand Pouhere Taonga',
    url: 'https://www.heritage.org.nz/list-details/102/Ferry%20Building',
  },
  260: {
    title: 'Auckland Harbour Bridge',
    description: 'The bridge opened with four lanes in 1959. A decade later, extensions clipped to its sides doubled the number of lanes.',
    source: 'NZ Transport Agency',
    url: 'https://www.nzta.govt.nz/projects/auckland-harbour-bridge/history',
  },
  268: {
    title: 'Maungawhau / Mount Eden',
    description: 'Maungawhau takes its name from the whau tree. Its last eruption, around 15,000 years ago, left a crater 50 meters deep.',
    source: 'Discover Auckland',
    url: 'https://www.aucklandnz.com/explore/maungawhau-mount-eden',
  },
  272: {
    title: 'Waikīkī Beach',
    description: 'The statue of Duke Kahanamoku overlooks this stretch of Oʻahu’s south shore, a gathering place for surfers and outrigger canoe paddlers.',
    source: 'Hawaiʻi Tourism Authority',
    url: 'https://www.gohawaii.com/islands/oahu/things-to-do/beaches/waikiki-beach',
  },
  278: {
    title: 'Lēʻahi / Diamond Head',
    description: 'The path up the crater dates to 1908. It began as part of the military defenses along Oʻahu’s coast.',
    source: 'Hawaiʻi State Parks',
    url: 'https://dlnr.hawaii.gov/dsp/hiking/Oahu/diamond-head-summit-trail/',
  },
  281: {
    title: 'ʻIolani Palace',
    description: 'The palace was completed in 1882. King Kalākaua and later his sister, Queen Liliʻuokalani, governed the Hawaiian Kingdom from here.',
    source: 'The Friends of ʻIolani Palace',
    url: 'https://www.iolanipalace.org/history/',
  },
  289: {
    title: 'Mission Dolores',
    description: 'Mission San Francisco de Asís is better known as Mission Dolores. Its original church is the oldest intact building in San Francisco.',
    source: 'National Park Service',
    url: 'https://www.nps.gov/juba/learn/historyculture/california-anza-trail-sites.htm',
  },
  292: {
    title: 'Painted Ladies',
    description: 'The Victorian houses stand in a row along Steiner Street, between Hayes and Grove. Alamo Square Park faces them from across the road.',
    source: 'San Francisco Travel',
    url: 'https://www.sftravel.com/things-to-do/attractions/iconic-sf/painted-ladies',
  },
  295: {
    title: 'Palace of Fine Arts',
    description: 'The rotunda and colonnades beside the lagoon began as part of the 1915 Panama-Pacific International Exposition.',
    source: 'San Francisco Recreation and Parks',
    url: 'https://sfrecpark.org/facilities/facility/details/Palace-of-Fine-Arts-423',
  },
};

/** Only call for the bundled world-postcards story. An unrecognised ID
 * must not fall through to a different chapter or a personal archive. */
export function samplePlaceContext(sceneId: string): SamplePlaceContext | undefined {
  const match = /^sb-postcard-([0-9]{3})$/.exec(sceneId);
  if (!match) return;
  const number = Number(match[1]);
  const landmark = stops[number];
  if (landmark) return { ...landmark, scope: 'landmark' };
  const city = chapters[Math.ceil(number / 15)];
  return city ? { ...city, scope: 'city' } : undefined;
}
