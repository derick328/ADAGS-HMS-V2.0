// Reception intake reference list. Village names were not supplied, so that field stays free text.
const wardLists: Record<string, Record<string, string>> = {
  Njombe: {
    'Njombe Rural': 'Idamba, Igongolo, Ikondo, Ikuna, Kichiwa, Kidegembye, Lupembe, Matembwe, Mfriga, Mtwango, Ninga',
    'Njombe Town': 'Ihanga, Iwungilo, Kifanya, Lugenge, Luponde, Makowo, Matola, Mjimwema, Njombe Mjini, Ramadhani, Utalingolo, Uwemba, Yakobi',
    'Makambako Town': 'Kitandililo, Kitisi, Kivavi, Lyamkena, Maguvani, Mahongole, Majengo, Makambako, Mjimwema, Mlowa, Mwembetogwa, Utengule',
    "Wanging'ombe": "Igima, Igosi, Igwachanya, Ilembula, Imalinyi, Itulahumba, Kidugala, Kijombe, Kipengele (Kipengere), Luduga, Makoga, Malangali, Mdandu, Saja, Udonja, Uhambule, Uhenga, Ulembwe, Usuka, Wangama, Wanging'ombe",
    Ludewa: "Ibumi, Iwela, Kilondo, Lifuma, Luana, Ludende, Ludewa, Lugarawa, Luilo, Lumbila, Lupanga, Lupingu, Madilu, Madope, Makonde, Manda, Masasi, Mavanga, Mawengi, Milo, Mkongobaki, Mlangali, Mundindi, Nkomang'ombe, Ruhuhu",
    Makete: "Bulongwa, Ikuwo, Iniho, Ipelele, Ipepo, Isapulano, Itundu, Iwawa, Kigala, Kigulu, Kinyika, Kipagalo (Kipagilo), Kitulo, Lupalilo, Lupila, Luwumbu, Mang'oto, Matamba, Mbalatse, Mfumbi, Mlondwe, Tandala, Ukwama",
  },
  Iringa: {
    'Iringa Rural': "Idodi, Ifunda, Ilolo Mpya (Ilolompya), Itunundu, Izazi, Kalenga, Kihanga, Kihorogota, Kising'a, Kiwere, Luhota, Lumuli, Lyamgungwe, Maboga, Magulilwa (Maguliwa), Mahuninga, Malengamakali, Masaka, Mboliboli, Mgama, Migoli, Mlenge, Mlowa, Mseke, Nyang'oro, Nzihi, Ulanda, Wasa",
    'Iringa Municipal': 'Gangilonga, Igumbilo, Ilala, Isakalilo, Kihesa, Kitanzini, Kitwiru, Kwakilosa, Makorongoni, Mivinjeni, Mkimbizi, Mkwawa, Mlandege, Mshindo, Mtwivila, Mwangata, Nduli, Ruaha',
    Kilolo: "Boma la Ng'ombe, Dabaga, Ibumu, Idete, Ihimbo, Ilula, Image, Irole, Kimala, Kising'a, Lugalo, Mahenge, Masisiwe, Mlafu, Mtitu, Ng'ang'ange, Ng'uruhe, Nyalumbu, Nyanzwa, Ruaha Mbuyuni, Udekwa, Uhambingeto, Ukumbi, Ukwega",
    Mufindi: 'Idete, Idunda, Ifwagi, Igombavanu (Igombavu), Igowole, Ihalimba, Ihanu, Ihowanza, Ikongosi, Ikweha, Itandula, Kasanga, Kibengu, Kiyowela, Luhunga (Luhanga), Maduma, Makungu, Malangali, Mapanda, Mbalamaziwa, Mdabulo, Mninga, Mpanga, Mtambula, Mtwango, Nyololo, Sadani',
    'Mafinga Town': 'Boma, Bumilayinga, Changarawe, Isalavanu, Kinyanambo, Rungemba, Sao Hill, Upendo, Wamb',
  },
  Mbeya: {
    'Mbeya City': 'Forest, Ghana, Iduda, Iganjo, Iganzo, Igawilo, Ilemi, Ilomba, Isanga, Isyesye, Itagano, Itende, Itezi, Itiji, Iwambi, Iyela, Iyunga, Iziwa, Kalobe, Maanga, Mabatini, Maendeleo, Majengo, Mbalizi Road, Mwakibete, Mwansekwa, Mwansanga, Nonde, Nsalaga, Nsoho, Nzovwe, Ruanda, Sinde, Sisimba, Tembela, Uyole',
    'Mbeya Rural': 'Bonde la Usongwe (Bonde la Songwe), Igale, Igoma, Ihango, Ijombe, Ikukwa, Ilembo, Ilungu, Inyala, Isuto, Itawa, Itewe, Iwiji, Iwindi, Iyunga Mapinduzi, Izyira (Izyra), Lwanjiro (Lwanjilo), Maendeleo, Masoko, Mjele, Mshewe, Nsalala, Santilya, Shizuvi, Swaya, Tembela, Ulenje, Utengule Usongwe',
    Mbarali: 'Chimala, Igava, Igurusi, Ihahi, Imalilo Songwe, Ipwani, Itamboleo, Kongolo, Lugelele, Luhanga, Madibira, Mahongole, Mapogoro, Mawindi, Miyombweni, Mwatenga, Ruiwa, Rujewa, Ubaruku, Utengule/Usangu',
    Chunya: "Bwawani, Chalangwa, Chokaa, Ifumbo, Itewe, Kambikatoto, Kasanga, Lupa Tingatinga, Luwalaje, Mafyeko, Makongorosi (Makongolosi), Mamba, Matundasi, Matwiga, Mbugani, Mkola, Mtanila, Nkung'ungu, Sangambi, Upendo",
    Rungwe: 'Bagamoyo, Bujela, Bulyaga, Ibighi, Ikuti, Ilima, Iponjola, Isongole, Itagata, Kawetele, Kinyala, Kisiba, Kisondela, Kiwira, Kyimo, Lufingo, Lupepo, Makandana, Malindo, Masebe, Masoko, Masukulu, Matwebe, Mpuguso, Msasani, Ndanto (Ndato), Nkunga, Suma, Swaya',
    Busokelo: 'Isange, Itete, Kabula, Kambasegela, Kandete, Kisegese, Lufilyo, Lupata, Luteba, Lwangwa, Mpata, Mpombo, Ntaba',
    Kyela: 'Bondeni, Bujonde, Busale, Ibanda, Ikama, Ikimba, Ikolo, Ipande, Ipinda, Ipyana, Itope, Itunge, Kajunjumele, Katumba Songwe, Kyela Mjini (Kyela), Lusungo, Mababu, Makwale, Matema, Mbugani, Mikoroshini, Muungano, Mwanganyanga, Mwaya, Ndandalo, Ndobo, Ngana, Ngonga, Njisi, Nkokwa, Nkuyu, Serengeti, Talatala',
  },
  Ruvuma: {
    'Songea Municipal': 'Bombambili, Lilambo, Lizaboni, Majengo, Matarawe, Mateka, Matogoro, Mfaranyaki, Misufini, Mjimwema, Mletele, Msamala, Mshangano, Mwengemshindo, Ndilimalitembo, Ruhuwiko, Ruvuma, SeedFarm, Songea Mjini (Mjini), Subira, Tanga',
    'Songea Rural': 'Kilagano, Kizuka, Liganga, Lilahi, Litapwasi, Litisha, Magagura, Maposeni, Matimira, Mbinga Mhalule, Mpandangindo (Mpandangino), Mpitimbi, Muhukuru (Muhuruku), Ndongosi, Parangu, Peramiho',
    Madaba: 'Gumbiro, Lituta, Mahanje, Matetereka, Matumbi, Mkongotema, Mtyangimbole, Wino',
    'Mbinga Rural': 'Amani Makoro, Kambarage, Kigonsera, Kihangi Mahuka, Kipapa, Kipololo, Kitumbalomo, Kitura, Langiro, Linda, Litembo, Litumbandyosi, Lukarasi, Maguu, Mapera, Matiri, Mbuji, Mhongozi, Mkako, Mkalanga (Mikalanga), Mkumbi, Mpapa, Muungano, Namswea, Ngima, Nyoni, Ruanda, Ukata, Wukiro',
    'Mbinga Town': 'Bethrehemu, Kagugu, Kihungu, Kikolo, Kilimani, Kitanda, Luhuwiko, Lusonga, Luwaita, Masumuni, Matarawe, Mateka, Mbambi, Mbangamao, Mbinga Mjini, Mbinga Mjini B, Mpepai, Myangayanga, Utiri',
    Namtumbo: 'Hanga, Kitanda, Ligera, Likuyuseka, Limamu, Lisimonji, Litola, Luchili, Luegu, Lusewa, Magazini, Mchomoro, Mgombasi, Mkongo Gulioni, Mkongo Nakawale, Mputa, Msindo, Msisima, Namabengo, Namtumbo, Rwinga',
    Nyasa: 'Chiwanda, Kihagara, Kilosa, Kingerikiti, Linga, Liparamba, Lipingo, Lituhi, Liuli, Liwundi, Luhangarasi, Lumeme, Mbaha, Mbambabay (Mbamba Bay), Mipotopoto, Mpepo, Mtipwili, Ngumbo, Tingi, Upolo',
    Tunduru: 'Chiwana, Jakika, Kalulu, Kidodoma, Ligoma, Ligunga, Lukumbule, Majengo, Majimaji, Marumba, Masonya, Matemanga, Mbati, Mbesa, Mchangani, Mchesi, Mchoteka, Mchuluka, Mindu, Misechela, Mlingoti Magharibi, Mlingoti Mashariki, Mtina, Muhuwesi, Nakapanya, Nakayaya, Nalasi Magharibi, Nalasi Mashariki, Namakambale, Namasakata, Namiungo, Nampungu, Namwinyu, Nandembo, Nanjoka, Ngapa, Sisikwasisi, Tinginya, Tuwemacho',
  },
};

export const TANZANIA_DISTRICT_WARDS: Record<string, Record<string, string[]>> = Object.fromEntries(
  Object.entries(wardLists).map(([region, districts]) => [region,
    Object.fromEntries(Object.entries(districts).map(([district, wards]) => [district, wards.split(', ')]))]),
);
