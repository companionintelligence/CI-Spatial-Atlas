/**
 * Who took the sample photographs. The photographs are part of Atlas, so their credits are too:
 * both have to work without a connection. public/stories/credits.html says the same on the web.
 */
export interface PhotoCredit {
  /** Name in public/stories, without the extension. */
  photo: string;
  title: string;
  /** The name they ask for, and what Atlas changed if that is more than the size. */
  author: string;
  licence: string;
  /** The photograph's own page on Wikimedia Commons. */
  href: string;
  /** The licence's page. A photograph in the public domain has none. */
  licenceHref?: string;
}

const PHOTOS: [photo: string, title: string, author: string, licence: string, file: string][] = [
  ['golden-gate', 'Golden Gate Bridge as seen from Battery East', '© Frank Schulenburg', 'CC BY-SA 4.0', 'Golden_Gate_Bridge_as_seen_from_Battery_East.jpg'],
  ['cable-car', 'Cable car 19 on Hyde Street, July 2023', 'Pi.1415926535', 'CC BY-SA 4.0', 'Cable_car_19_on_Hyde_Street,_July_2023.JPG'],
  ['coit', 'Coit Tower 1', 'Ryan Schwark', 'CC0', 'Coit_Tower_1.jpg'],
  ['ferry-building', 'Ferry Building San Francisco from Hyatt Regency with R-Evolution and Bay Bridge 2026 dllu', 'Daniel Lu (User:dllu), cropped', 'CC BY-SA 4.0', 'Ferry_Building_San_Francisco_from_Hyatt_Regency_with_R-Evolution_and_Bay_Bridge_2026_dllu.jpg'],
  ['grand-central', 'Image-Grand central Station Outside Night 2', 'Eric Baetscher (Fcb981)', 'CC BY-SA 3.0', 'Image-Grand_central_Station_Outside_Night_2.jpg'],
  ['brooklyn', 'Brooklyn Bridge and the Lower Manhattan skyline from Pebble Beach, New York', 'Christian David', 'CC BY-SA 4.0', 'Brooklyn_Bridge_and_the_Lower_Manhattan_skyline_from_Pebble_Beach,_New_York.jpg'],
  ['trinity', 'Trinity Church looking down Wall Street, Manhattan, NY', 'Lerxst15', 'CC BY-SA 4.0', 'Trinity_Church_looking_down_Wall_Street,_Manhattan,_NY.jpg'],
  ['hallgrimskirkja', 'Hallgrimskirkja mai 2026', 'Steinninn', 'CC BY 4.0', 'Hallgrimskirkja_mai_2026.jpg'],
  ['reykjavik', 'Reykjavik rooftops', 'Bjørn Giesenbauer', 'CC BY-SA 2.0', 'Reykjavik_rooftops.jpg'],
  ['tjornin', 'Tjörnin, Reykjavik', 'Helgi Hall from Reykjavík, Iceland', 'CC BY 2.0', 'Tj%C3%B6rnin,_Reykjavik.jpg'],
  ['london-eye', 'London-Eye-2009', 'Khamtran', 'CC BY-SA 3.0', 'London-Eye-2009.JPG'],
  ['st-pauls', 'St Pauls aerial (cropped)', 'Mark Fosh', 'CC BY 2.0', 'St_Pauls_aerial_(cropped).jpg'],
  ['tower-bridge', 'Tower Bridge at Dawn', 'Fuzzypiggy', 'CC BY-SA 3.0', 'Tower_Bridge_at_Dawn.jpg'],
  ['notre-dame', 'Notre-Dame de Paris, 4 October 2017', 'Ali Sabbagh', 'CC0', 'Notre-Dame_de_Paris,_4_October_2017.jpg'],
  ['arc', 'Arc de Triomphe - Août 2026', 'ZeusUpsistos', 'CC BY-SA 4.0', 'Arc_de_Triomphe_-_Ao%C3%BBt_2026.jpg'],
  ['eiffel', 'Tour Eiffel Wikimedia Commons (cropped)', 'Benh LIEU SONG', 'Public domain', 'Tour_Eiffel_Wikimedia_Commons_(cropped).jpg'],
  ['lisbon-cathedral', 'West facade of Lisbon Cathedral (retouched)', 'Diego Delso', 'CC BY-SA 4.0', 'West_facade_of_Lisbon_Cathedral_(retouched).jpg'],
  ['discoveries', 'Padrão Descobrimentos April 2009-3c', 'Alvesgaspar', 'CC BY-SA 3.0', 'Padr%C3%A3o_Descobrimentos_April_2009-3c.jpg'],
  ['belem', 'Torre Belém April 2009-4a', 'Alvesgaspar', 'CC BY-SA 3.0', 'Torre_Bel%C3%A9m_April_2009-4a.jpg'],
  ['accra', 'Fishermen in Jamestown, Accra 02', 'Angela L. Rak', 'CC BY-SA 4.0', 'Fishermen_in_Jamestown,_Accra_02.jpg'],
  ['nkrumah', 'Kwame Nkrumah Memorial Park', 'Erik B. Anderson', 'CC BY-SA 4.0', 'Kwame_Nkrumah_Memorial_Park.jpg'],
  ['black-star', 'Independence Square, Accra, Ghana', 'Rjruiziii', 'CC BY-SA 3.0', 'Independence_Square,_Accra,_Ghana.JPG'],
  ['blue-mosque', 'Istanbul (34223582516) (cropped)', 'Pedro Szekely from Los Angeles, USA', 'CC BY-SA 2.0', 'Istanbul_(34223582516)_(cropped).jpg'],
  ['sophia', 'Hagia Sophia (228968325).jpeg', 'Adli Wahid', 'CC BY-SA 3.0', 'Hagia_Sophia_(228968325).jpeg'],
  ['topkapi', 'Topkapı - 01', 'Carlos Delgado', 'CC BY-SA 3.0', 'Topkap%C4%B1_-_01.jpg'],
  ['galata', 'Galata Bridge from Galata Tower', 'Rrburke', 'CC BY-SA 3.0', 'Galata_Bridge_from_Galata_Tower.JPG'],
  ['cairo-museum', '1897 bis 1902 wurde das Ägyptische Museum in Kairo gebaut. 04', 'Holger Uwe Schmitt', 'CC BY-SA 4.0', '1897_bis_1902_wurde_das_%C3%84gyptische_Museum_in_Kairo_gebaut._04.jpg'],
  ['pyramid', 'Great Pyramid of Giza - Pyramid of Khufu', 'Douwe C. van der Zee', 'CC BY-SA 4.0', 'Great_Pyramid_of_Giza_-_Pyramid_of_Khufu.jpg'],
  ['sphinx', 'Sphinx with the third pyramid', 'Hesham Ebaid', 'CC0', 'Sphinx_with_the_third_pyramid.jpg'],
  ['burj', 'Burj Khalifa (worlds tallest building) and the Dubai skyline (25781049892)', 'imran shahabuddin', 'CC BY 2.0', 'Burj_Khalifa_(worlds_tallest_building)_and_the_Dubai_skyline_(25781049892).jpg'],
  ['creek', 'The view of Dubai Creek', 'Phil6007', 'CC BY-SA 4.0', 'The_view_of_Dubai_Creek.jpg'],
  ['dubai-marina', 'Dubai Marina Skyline', 'Norlando Pobre', 'CC BY 2.0', 'Dubai_Marina_Skyline.jpg'],
  ['taj', 'Taj Mahal Palace Hotel photo', 'Photofinder.cr2', 'CC BY-SA 4.0', 'Taj_Mahal_Palace_Hotel_photo.jpg'],
  ['terminus', 'Chhatrapati shivaji terminus, esterno 01', 'Sailko', 'CC BY 3.0', 'Chhatrapati_shivaji_terminus,_esterno_01.jpg'],
  ['lumphini', 'Aerial view of Lumphini Park', 'Terence Ong', 'CC BY 2.5', 'Aerial_view_of_Lumphini_Park.jpg'],
  ['grand-palace', '0005574 - Wat Phra Kaew 006', 'Preecha.MJ', 'CC BY-SA 4.0', '0005574_-_Wat_Phra_Kaew_006.jpg'],
  ['wat-arun', 'เจดีย์ประธานทรงปรางค์วัดอรุณ2', 'Mastertongapollo', 'CC BY-SA 4.0', '%E0%B9%80%E0%B8%88%E0%B8%94%E0%B8%B5%E0%B8%A2%E0%B9%8C%E0%B8%9B%E0%B8%A3%E0%B8%B0%E0%B8%98%E0%B8%B2%E0%B8%99%E0%B8%97%E0%B8%A3%E0%B8%87%E0%B8%9B%E0%B8%A3%E0%B8%B2%E0%B8%87%E0%B8%84%E0%B9%8C%E0%B8%A7%E0%B8%B1%E0%B8%94%E0%B8%AD%E0%B8%A3%E0%B8%B8%E0%B8%932.jpg'],
  ['merlion', 'Singapore Skyline 2019-10', 'Unwicked', 'CC BY-SA 4.0', 'Singapore_Skyline_2019-10.jpg'],
  ['singapore', 'Marina Bay skyline sunset', 'Peter Nguyen', 'CC0', 'Marina_Bay_skyline_sunset_(Unsplash).jpg'],
  ['gardens', 'Supertree Grove, Gardens by the Bay, Singapore - 20120712-02', 'Shiny Things.', 'CC BY 2.0', 'Supertree_Grove,_Gardens_by_the_Bay,_Singapore_-_20120712-02.jpg'],
  ['star-ferry', 'Tsim Sha Tsui Ferry Pier', 'Baycrest', 'CC BY-SA 2.5', 'Tsim_Sha_Tsui_Ferry_Pier.jpg'],
  ['peak', 'High West and Victoria Peak from Victoria Gap (crop1)', 'Daniel Case', 'CC BY-SA 3.0', 'High_West_and_Victoria_Peak_from_Victoria_Gap_(crop1).jpg'],
  ['buddha', 'Tian Tan Buddha 2023081302', 'Huangdan2060', 'CC BY 4.0', 'Tian_Tan_Buddha_2023081302.jpg'],
  ['inari', 'Torii path with lantern at Fushimi Inari Taisha Shrine, Kyoto, Japan', 'Basile Morin', 'CC BY-SA 4.0', 'Torii_path_with_lantern_at_Fushimi_Inari_Taisha_Shrine,_Kyoto,_Japan.jpg'],
  ['kiyomizu', 'Kiyomizu', 'Jordy Meow', 'CC BY-SA 3.0', 'Kiyomizu.jpg'],
  ['kinkaku', 'Golden Pavilion Kinkaku-ji water mirror 2024', 'Nacaru', 'CC BY-SA 4.0', 'Golden_Pavilion_Kinkaku-ji_water_mirror_2024.jpg'],
  ['tokyo-tower', 'Tokyo Tower 2023', 'Akonnchiroll', 'CC BY-SA 4.0', 'Tokyo_Tower_2023.jpg'],
  ['sensoji', 'Sensoji 2023', 'Akonnchiroll', 'CC0', 'Sensoji_2023.jpg'],
  ['shibuya', 'Shibuya Crossing, Aerial', 'David Kernan', 'CC BY 4.0', 'Shibuya_Crossing,_Aerial.jpg'],
  ['opera-house', 'Sydney opera house side view', 'Mfield, Matthew Field, http://www.photography.mattfield.com', 'CC BY-SA 3.0', 'Sydney_opera_house_side_view.jpg'],
  ['harbour-bridge', 'Sydney Harbour Bridge-16 October 2025', 'Servite et contribuere', 'CC0', 'Sydney_Harbour_Bridge-16_October_2025.jpg'],
  ['bondi', 'Bondi from above', 'Nick Ang', 'CC BY-SA 4.0', 'Bondi_from_above.jpg'],
  ['auckland-ferry', 'Auckland Ferry Terminal from Harbour', 'Alexander Klink', 'CC BY 3.0', 'Auckland_Ferry_Terminal_from_Harbour.jpg'],
  ['auckland-bridge', 'Auckland Harbour Bridge - August 2024', 'MrSeabody', 'CC0', 'Auckland_Harbour_Bridge_-_August_2024.jpg'],
  ['eden', 'Mount Eden from Maungawhau (Mount Eden)', 'russellstreet', 'CC BY-SA 2.0', 'Mount_Eden_from_Maungawhau_(Mount_Eden).jpg'],
  ['waikiki', 'City of Waikiki view', 'Pickle the cool', 'CC BY-SA 4.0', 'City_of_Waikiki_view.jpg'],
  ['diamond-head', 'Diamond Head Hawaii From Round Top Rd', 'mar1865', 'CC BY-SA 3.0', 'Diamond_Head_Hawaii_From_Round_Top_Rd.JPG'],
  ['iolani', 'Iolani Palace (51872681413)', 'Gage Skidmore from Surprise, AZ, United States of America', 'CC BY-SA 2.0', 'Iolani_Palace_(51872681413).jpg'],
  ['mission', 'Mission Dolores (1165072805)', 'David Ohmer from Cincinnati, USA', 'CC BY 2.0', 'Mission_Dolores_(1165072805).jpg'],
  ['painted-ladies', 'Painted Ladies San Francisco January 2013 panorama 2', 'King of Hearts / Wikimedia Commons', 'CC BY-SA 3.0', 'Painted_Ladies_San_Francisco_January_2013_panorama_2.jpg'],
  ['palace', 'Palace of Fine Arts (16794p)', 'Rhododendrites', 'CC BY-SA 4.0', 'Palace_of_Fine_Arts_(16794p).jpg'],
];

function licencePage(licence: string): string | undefined {
  if (licence === 'CC0') return 'https://creativecommons.org/publicdomain/zero/1.0/';
  const [, terms, version] = /^CC (\S+) (\S+)$/.exec(licence) ?? [];
  return terms && `https://creativecommons.org/licenses/${terms.toLowerCase()}/${version}/`;
}

export const PHOTO_CREDITS: readonly PhotoCredit[] = PHOTOS.map(([photo, title, author, licence, file]) => ({
  photo, title, author, licence, licenceHref: licencePage(licence),
  href: `https://commons.wikimedia.org/wiki/File:${file}`,
}));

/** The credit for a picture, when it is one of Atlas's own. */
export function photoCredit(url: string | undefined): PhotoCredit | undefined {
  const photo = /^\/stories\/([\w-]+)\.jpg$/.exec(url ?? '')?.[1];
  return photo ? PHOTO_CREDITS.find((credit) => credit.photo === photo) : undefined;
}
