import type { WebsiteFontSource } from '@/components/fontFinderWebFonts'

export type Entry = [name: string, page: string, asset: string, weight?: number, italic?: 0 | 1]
type SourceCatalog = Partial<Record<WebsiteFontSource, Entry[]>>

// Public previews and specimen pages from the providers' font catalogs.
export const catalog: Record<'bengali' | 'english', SourceCatalog> = {
  "bengali": {
    "lipighor": [
      ["ভাষা ৫২", "https://lipighor.com/Bhasa52.html", "https://lipighor.com/webfont/Bhasa52.woff2?V=2.0"],
      ["আদর নোয়াখালী", "https://lipighor.com/AdorNoakhali.html", "https://lipighor.com/webfont/noakhali2.woff2?V=2.0"],
      ["নিলাদ্রী নদীয়া", "https://lipighor.com/NiladriNodia.html", "https://lipighor.com/webfont/nodia.woff2?V=2.0"],
      ["অমরজীবন", "https://lipighor.com/AlinurOmorjibon.html", "https://lipighor.com/webfont/AlinurOmorjibon.woff2"],
      ["পূর্ণ প্রাণ", "https://lipighor.com/PurnoPran.html", "https://lipighor.com/webfont/PurnoPranN.woff2"],
      ["কাইয়ুম সীমান্ত", "https://lipighor.com/KaiumSimanto.html", "https://lipighor.com/webfont/KaiumSimanto.woff2?New"],
      ["আলিনুর মায়াবতী", "https://lipighor.com/AlinurMayaboti.html", "https://lipighor.com/webfont/AlinurMayaboti.woff2"],
      ["আলিনুর নবীন", "https://lipighor.com/AlinurNobin.html", "https://lipighor.com/webfont/AlinurNobin.woff2"],
      ["শহীদ তাহির জামান প্রিয়", "https://lipighor.com/ShohidTahirZamanPriyo.html", "https://lipighor.com/webfont/TahirZamanFx.woff2?New"],
      ["আবু জে এম আককাস", "https://lipighor.com/AbuJMAkkas.html", "https://lipighor.com/webfont/AbuJMAkkas.woff2"],
      ["আলিনুর বিনয়", "https://lipighor.com/AlinurBinoy.html", "https://lipighor.com/webfont/AlinurBinoy.woff2"],
      ["সুইট রূপম", "https://lipighor.com/SweetRupam.html", "https://lipighor.com/webfont/SweetRupam.woff2"],
      ["আলিনুর কুয়াশা", "https://lipighor.com/AlinurKuyasha.html", "https://lipighor.com/webfont/AlinurKuyasha.woff2"],
      ["আলিনুর বাংলাবর্ণ", "https://lipighor.com/AlinurBanglaborno.html", "https://lipighor.com/webfont/AlinurBanglaborno.woff2"],
      ["আলিনুর সংবাদপত্র", "https://lipighor.com/AlinurSangbadpatra.html", "https://lipighor.com/webfont/AlinurSangbadpatra.woff2"],
      ["আলিনুর তুমাতুল", "https://lipighor.com/AlinurTumatul.html", "https://lipighor.com/webfont/AlinurTumatul.woff2"],
      ["মানোয়ার নীহার", "https://lipighor.com/ManowarNihar.html", "https://lipighor.com/webfont/ManowarNihar.woff2"],
      ["এস কে বিশাল", "https://lipighor.com/SKBishal.html", "https://lipighor.com/webfont/SKBishal.woff2"],
      ["হালদার সৌরিক", "https://lipighor.com/HalderSourik.html", "https://lipighor.com/webfont/HalderSourik.woff2"],
      ["মানোয়ার মুর্শিদাবাদ", "https://lipighor.com/ManowarMurshidabad.html", "https://lipighor.com/webfont/ManowarMurshidabad.woff2"],
      ["আলিনুর স্নিগ্ধা", "https://lipighor.com/AlinurSnigdha.html", "https://lipighor.com/webfont/AlinurSnigdha.woff2"],
      ["নাহিদা বর্ণমালা", "https://lipighor.com/NahidaBornomala.html", "https://lipighor.com/webfont/NahidaBornomala.woff2"],
      ["আলিনুর প্রত্যয়ী", "https://lipighor.com/AlinurProttoyoee.html", "https://lipighor.com/webfont/AlinurProttoyoee.woff2"],
      ["আলিনুর কুড়িগ্রাম", "https://lipighor.com/AlinurKurigram.html", "https://lipighor.com/webfont/AlinurKurigram.woff2"],
      ["আলিনুর দৃষ্টান্ত", "https://lipighor.com/AlinurDristanto.html", "https://lipighor.com/webfont/AlinurDristanto.woff2?V=2.0"],
      ["মানোয়ার ফিঙে", "https://lipighor.com/ManowarFinge.html", "https://lipighor.com/webfont/ManowarFinge.woff2?V=2.0"],
      ["লিয়াকত তাওহিদ", "https://lipighor.com/LiakatTawhid.html", "https://lipighor.com/webfont/LiakatTawhid.woff2?V=2.0"],
      ["আলিনুর ইছামতি", "https://lipighor.com/AlinurIchamati.html", "https://lipighor.com/webfont/AlinurIchamati.woff2?V=2.0"],
      ["আলিনুর বৈশাখ", "https://lipighor.com/AlinurBoisakh.html", "https://lipighor.com/webfont/AlinurBoisakh.woff2?V=2.0"],
      ["হিমালয়", "https://lipighor.com/Himaloy.html", "https://lipighor.com/webfont/Himaloy.woff2?V=2.0"]
    ],
    "fontbd": [
      ["মাহফুজ মারুফ", "https://fontbd.com/free-font/mahfuz-maruf/", "https://fontbd.com/webfont/BANMahfuzMaruf.woff2?ver=1"],
      ["মাহিন আলাপন", "https://fontbd.com/free-font/mahin-alapan/", "https://fontbd.com/webfont/FNMahinAlapan.woff2?ver=1"],
      ["বর্ণ বাংলা", "https://fontbd.com/free-font/borno-bangla/", "https://fontbd.com/webfont/FNBornobangla.woff2?ver=1"],
      ["শহীদ আবু সাঈদ", "https://fontbd.com/free-font/abu-sayed/", "https://fontbd.com/webfont/AbuSayed-Regular.woff2"],
      ["হাদি", "https://fontbd.com/free-font/hadi/", "https://fontbd.com/webfont/Hadi.woff2"],
      ["রাকীব বর্ণমালা", "https://fontbd.com/free-font/rakib-bornomala/", "https://fontbd.com/webfont/FNRakibBornomalaUnicode.woff2?ver=1"],
      ["মাহিন আকলিমা", "https://fontbd.com/free-font/mahin-aklima/", "https://fontbd.com/webfont/FNMahinAklima.woff2?ver=1"],
      ["ইনসাফ", "https://fontbd.com/free-font/insaf/", "https://fontbd.com/webfont/Insaf-Normal.woff2?ver=1"],
      ["আরাফাত নোয়াখালী", "https://fontbd.com/free-font/arafat-noakhali/", "https://fontbd.com/webfont/FNArafatNoakhali-Regular.woff2?ver=1"],
      ["শহীদ ওসমান হাদি", "https://fontbd.com/free-font/sohid-osman-hadi/", "https://fontbd.com/webfont/SohidOsmanHadi-Bold.woff2?ver=1"],
      ["আব্দুল্লাহ মোমেনশাহী", "https://fontbd.com/free-font/abdullah-momenshahi/", "https://fontbd.com/webfont/FNAbdullahMomenshahiAM.woff2"],
      ["মাহিন রাফিদ", "https://fontbd.com/free-font/mahin-rafid/", "https://fontbd.com/webfont/FNMahinRafid.woff2"],
      ["মাহিন শুকরান লিপি", "https://fontbd.com/free-font/mahin-shukran-lipi/", "https://fontbd.com/webfont/FNMahinShukranLipiRegular.woff2"],
      ["মাহিন দুই দশক", "https://fontbd.com/free-font/mahin-dui-dashok/", "https://fontbd.com/webfont/FNMahinDuiDashok.woff2"],
      ["তাজ নগর", "https://fontbd.com/free-font/taj-nagar/", "https://fontbd.com/webfont/FNTajNagarUnicode.woff2"],
      ["বর্ণমালা", "https://fontbd.com/free-font/bornomala/", "https://fontbd.com/webfont/Bornomala-Regular.woff2"],
      ["মাহিন ঢাকা নগরী", "https://fontbd.com/free-font/dhaka-nagari/", "https://fontbd.com/webfont/FNMahinDhakaNagariAM.woff2"],
      ["মাহিন নড়াইল টাইপ", "https://fontbd.com/free-font/mahin-narail-type/", "https://fontbd.com/webfont/FNMahinNarailTypeAMRegular-FNMahinNarailTypeAMRegular.woff2"],
      ["ময়না শালিক", "https://fontbd.com/free-font/moyna-shalik/", "https://fontbd.com/webfont/FNMoynaShalikUnicode.woff2"],
      ["ফারুক সনদ", "https://fontbd.com/free-font/faruq-sonod/", "https://fontbd.com/webfont/FnFaruqSonodunicode.woff2"],
      ["মাহিন ইরাবতি এসএইউ", "https://fontbd.com/free-font/mahin-eraboti-sau/", "https://fontbd.com/webfont/FNMahinErabotiSAUUnicodeRegular-FNMahinErabotiSAUUnicodeRegular.woff2"],
      ["অক্ষর", "https://fontbd.com/free-font/akkhor/", "https://fontbd.com/webfont/Akkhor.woff2"],
      ["হরুফে তারেক", "https://fontbd.com/free-font/horufe-tareq/", "https://fontbd.com/webfont/FNHoropeTareqUnicode.woff2"],
      ["কর্ণফুলি", "https://fontbd.com/free-font/kornofuli/", "https://fontbd.com/webfont/Kornofuli.woff2"]
    ]
  },
  "english": {
    "fontshare": [
      ["Array", "https://www.fontshare.com/fonts/array", "https://cdn.fontshare.com/wf/4QBZHM3FOPYBI67YBLLWZV6ZYIUQTKEE/RXSUFPNEA6YXGQDMHMP3OODY6UWXRJBM/C6VM2RT4EU2NNT5XZWVYHR7WOIOGM4EU.woff2", 400, 0],
      ["Author", "https://www.fontshare.com/fonts/author", "https://cdn.fontshare.com/wf/UETRYMOV7YFW7JHYHVOHEDDKKQBRQ3FT/SYXMTMEWAJJEDDXMTQNSJQ2DG3V6IN2Z/S4GQQ4OYJXECEGW3QXXIXQSCERFDR6WC.woff2", 400, 0],
      ["Bespoke Serif", "https://www.fontshare.com/fonts/bespoke-serif", "https://cdn.fontshare.com/wf/DGL7AR63QELJFTOEASXHFYM5NAKYODNK/GYJUWP667LEHZ5W2WM5CQDIWDFJX2DFY/DLLWXFUYSJGEWBBZLWVRWRKWK2K5HHIO.woff2", 400, 0],
      ["Bespoke Slab", "https://www.fontshare.com/fonts/bespoke-slab", "https://cdn.fontshare.com/wf/LT6CUPYRZ2JVDEFNZ2YVFQVDBYQ6HAJE/KHSOPSBQK7EFD27XA47KJCHMDUJ5CCEM/2IULMYS7GXHFHXL3JBAVQ3SQRKK2KG5A.woff2", 400, 0],
      ["Boska", "https://www.fontshare.com/fonts/boska", "https://cdn.fontshare.com/wf/XWA5B7QYO35APXAF3YE3ZGLUEKXM5AUE/OM4E67LNKOMULZHKAOYI4D5ITKBZEHPB/2WOBSOJLL4JK7IHX3NLDIY3DAIT52O4K.woff2", 400, 0],
      ["Cabinet Grotesk", "https://www.fontshare.com/fonts/cabinet-grotesk", "https://cdn.fontshare.com/wf/J6PPRPKWXDUIYA47IXLEQB4R4OPVYDQH/N2ZXAXWEHVMLISD2TIXJC7EF4GOY43L4/NXM4Z4TDCMYWBZ7AVI2N6DQ5VMWNENMU.woff2", 400, 0],
      ["Cabinet Grotesk", "https://www.fontshare.com/fonts/cabinet-grotesk", "https://cdn.fontshare.com/wf/XMXWOHABYLQDJ42L65EFRYNVRY37HQCB/B2O4O6V3JMFM2WDCYQI3A47L5U4THDUL/WN5274VQ3AUBDFP74GB4EC4XYJ3EKVNE.woff2", 700, 0],
      ["Chillax", "https://www.fontshare.com/fonts/chillax", "https://cdn.fontshare.com/wf/WSPWZKQM26GGKSLVGSP2CFUHUMS5BCYQ/UE3YJANJM3SE3IWT4TOMYQVMLCQ6GZGG/XESIRBQU62YFBC7YQZI6D2NT5CNZ4PPU.woff2", 400, 0],
      ["Clash Display", "https://www.fontshare.com/fonts/clash-display", "https://cdn.fontshare.com/wf/VFMK2COV3DN37JR7JQ4CAOJPZ7KWKNY7/ODD5YJNDLHZZB2MIT3DPVH4EIHAMZ34D/BSY64LPTT3OPLVKAZKL3AHKRWZ3D74AC.woff2", 400, 0],
      ["Clash Display", "https://www.fontshare.com/fonts/clash-display", "https://cdn.fontshare.com/wf/BFBSY7LX5W2U2EROCLVVTQP4VS7S4PC3/IIUX4FGTMD2LK2VWD3RVTAS4SSMUN7B5/53RZKGODFYDW3QHTIL7IPOWTBCSUEZK7.woff2", 700, 0],
      ["Clash Grotesk", "https://www.fontshare.com/fonts/clash-grotesk", "https://cdn.fontshare.com/wf/O462VY6O6FTQCS72XVMTQHXAM4NN5CY3/TWF57ITZORMJ3MEWLQQIVO6BMXIB6FUR/MJQFMMOTEGNXDVM7HBBDTQHTVB2M7Y6G.woff2", 400, 0],
      ["Erode", "https://www.fontshare.com/fonts/erode", "https://cdn.fontshare.com/wf/6F76RMHFNUMAWUR6FGCXVQGFZMKZHHLB/F5HOKHQFYHQHSI7YYDIPL5ZJMWQYM6CT/SMFAKKZYPUS6JMKLX3YWBR33XTVQTN5D.woff2", 400, 0],
      ["Gambarino", "https://www.fontshare.com/fonts/gambarino", "https://cdn.fontshare.com/wf/ZINX7PW4XMYISLZAZKYY4QHYYHYNPKAV/Z54IGKTR4PBLA5KTYL3IDQZHFQPJJVNZ/6KBHT5NXCZVM6GHTPKGIR6DXZLQAYIFK.woff2", 400, 0],
      ["General Sans", "https://www.fontshare.com/fonts/general-sans", "https://cdn.fontshare.com/wf/MFQT7HFGCR2L5ULQTW6YXYZXXHMPKLJ3/YWQ244D6TACUX5JBKATPOW5I5MGJ3G73/7YY3ZAAE3TRV2LANYOLXNHTPHLXVWTKH.woff2", 400, 0],
      ["General Sans", "https://www.fontshare.com/fonts/general-sans", "https://cdn.fontshare.com/wf/KWXO5X3YW4X7OLUMPO4X24HQJGJU7E2Q/VOWUQZS3YLP66ZHPTXAFSH6YACY4WJHT/NIQ54PVBBIWVK3PFSOIOUJSXIJ5WTNDP.woff2", 700, 0],
      ["Melodrama", "https://www.fontshare.com/fonts/melodrama", "https://cdn.fontshare.com/wf/VEUKFNC77KIIUSHNOWJWAF2K4XRJIN3O/QVM7H4UBRHRYAZVIJFG42NIFQOHEU4LT/RSPG5F452B5Q23RR6KSVIVZS3KHJF6UY.woff2", 400, 0],
      ["Nippo", "https://www.fontshare.com/fonts/nippo", "https://cdn.fontshare.com/wf/U7JSLDUPOD4CH2AU5H6SM6CTOVK6PG6Z/SNDLV7SPHQN4WOXGU7TVOIAJHZT4EK44/VRZUBY2RFQGFI5FK7Z6TUCJRE5WBEFEN.woff2", 400, 0],
      ["Panchang", "https://www.fontshare.com/fonts/panchang", "https://cdn.fontshare.com/wf/3EYR5VZG7BOTQNLB34TX4FUZFGX2YCCM/SFOY6ZPN4VTCDQSAJXRUH6WO332MUVIJ/K6CYW4ZSO2LJE4GQSX5LXSHNP2RCBS3K.woff2", 400, 0],
      ["Pilcrow Rounded", "https://www.fontshare.com/fonts/pilcrow-rounded", "https://cdn.fontshare.com/wf/QT4CYRMMCSPIHTO635GDUTTAEHGLRQ54/MYVNSUIXZDTIB4UZKPO2L6VG72I633DS/6KQY4JB7EWYXSXKZEY5XPSJRA3OVSO2C.woff2", 400, 0],
      ["Ranade", "https://www.fontshare.com/fonts/ranade", "https://cdn.fontshare.com/wf/VTABUNXESC35DOCRFNLIWPSTHJEOCY4Q/GIHU5SZ7WYPXDURVYYYDCWYCQVT4M3H6/RXZ46KOEDGXL7HVIXMJIAZICDYUR5QZJ.woff2", 400, 0],
      ["Satoshi", "https://www.fontshare.com/fonts/satoshi", "https://cdn.fontshare.com/wf/TTX2Z3BF3P6Y5BQT3IV2VNOK6FL22KUT/7QYRJOI3JIMYHGY6CH7SOIFRQLZOLNJ6/KFIAZD4RUMEZIYV6FQ3T3GP5PDBDB6JY.woff2", 400, 0],
      ["Satoshi", "https://www.fontshare.com/fonts/satoshi", "https://cdn.fontshare.com/wf/LAFFD4SDUCDVQEXFPDC7C53EQ4ZELWQI/PXCT3G6LO6ICM5I3NTYENYPWJAECAWDD/GHM6WVH6MILNYOOCXHXB5GTSGNTMGXZR.woff2", 700, 0],
      ["Stardom", "https://www.fontshare.com/fonts/stardom", "https://cdn.fontshare.com/wf/55LJGATMQKPK2BTD7N2IXUHALPWNZDNS/GHNSWJKY6KQGQZNHIGVGKP3PVRORBVBW/NPPNOUBFWCNOP7IJUAHBBDRSDI2ZAE7F.woff2", 400, 0],
      ["Supreme", "https://www.fontshare.com/fonts/supreme", "https://cdn.fontshare.com/wf/UDGUA26XVGIV6IQWMQNGGAL7FQZFY227/E6HQU6YVWTGYX3KW3DF66KAAJ224ZDU6/5ZZU4JM62PS7KOJ7BOKLPL3AEO2G76TS.woff2", 400, 0],
      ["Switzer", "https://www.fontshare.com/fonts/switzer", "https://cdn.fontshare.com/wf/BLNB4FAQFNK56DWWNF7PMGTCOTZHOEII/ST3WKSSDMBK2MIQQO3MAVYWLF4FTOLFV/6IN5WOLRCYP4G4MOCOHOMXNON6Q7MDAR.woff2", 400, 0],
      ["Synonym", "https://www.fontshare.com/fonts/synonym", "https://cdn.fontshare.com/wf/DFYGA7EPVEG7D7UPFPAIYFH2F4NM27PX/EVVPJ6WZV4QLGKO7KZL6GMJI3CXH433B/EMRNL4XMLBJQUVRD4I5XB7IIBFI5JC3Z.woff2", 400, 0],
      ["Tanker", "https://www.fontshare.com/fonts/tanker", "https://cdn.fontshare.com/wf/ATKS7EHYU4PKFTXRA4UFAHPY7XS75QMY/OYTCFLQCR7FVKK7FIO7TCJPY4YG22I3S/GKSURDSYOFIC3Y6F5SMWSENDSAB2YMKC.woff2", 400, 0],
      ["Technor", "https://www.fontshare.com/fonts/technor", "https://cdn.fontshare.com/wf/NF4IWRA6PNPPIYDTGS5XRNNMVEGVLZIX/DRSFIAYLKTCDDRGPFVNKKZB2FQOWN2HB/JCAROJ7ESNRN2KMIVGFFBB2ZPRGTA24L.woff2", 400, 0],
      ["Zodiak", "https://www.fontshare.com/fonts/zodiak", "https://cdn.fontshare.com/wf/ECUEQQ5BLZLFJS3PPLWOEEVS7SQONQMH/WNTXEMDDVWUVWDURRKDXCJC6G7TMP277/TBWKTFSYABV4KN4GNIJMAOQUOTYBUWB3.woff2", 400, 0]
    ],
    "fontlibrary": [
      ["CMU Serif", "https://fontlibrary.org/font/cmu-serif", "https://fontlibrary.org/assets/fonts/cmu-serif/6fcdeb7a603e986ae49da1030eb1966b/01643be9fa75a4523c77ac348b242aed/CMUSerifRoman.ttf", 400, 0],
      ["Code New Roman", "https://fontlibrary.org/font/code-new-roman", "https://fontlibrary.org/assets/fonts/code-new-roman/2a82f29eedcdfe52fc23336e2e30ac22/8c7880d87d40918ec9c70e9de12a219d/CodeNewRomanRegular.otf", 400, 0],
      ["Cooper Hewitt", "https://fontlibrary.org/font/cooper-hewitt", "https://fontlibrary.org/assets/fonts/cooper-hewitt/cbff2bac99d77efd80f9b17689bcfc8c/375f05aace97ea5be7690c422e629fa6/CooperHewittBook.otf", 400, 0],
      ["Fantasque Sans Mono", "https://fontlibrary.org/font/fantasque-sans-mono", "https://fontlibrary.org/assets/fonts/fantasque-sans-mono/99bd6bf2755c7f6b5f5c62daf6807aea/a63f328e41f79a297796c7a3744e5f1c/FantasqueSansMonoRegular.otf", 400, 0],
      ["Jellee", "https://fontlibrary.org/font/jellee-typeface", "https://fontlibrary.org/assets/fonts/jellee-typeface/1fbc36aef06ab2a80198ab7ca99fb208/82678b410c8ac5b076912cf3820f90ec/JelleeBold.otf", 400, 0],
      ["Libre Caslon Text", "https://fontlibrary.org/font/libre-caslon-text", "https://fontlibrary.org/assets/fonts/libre-caslon-text/4462e308dc24d0ba764bf525cee18749/2f8efe1daf177284441a0e53072875e4/LibreCaslonTextRegular.otf", 400, 0],
      ["Railway Sans", "https://fontlibrary.org/font/railway-sans", "https://fontlibrary.org/assets/fonts/railway-sans/9f707f44ac7fca4fb8371e69b19df471/6a9204283f95c8aadecaf7242eb83265/RailwayRegular.otf", 400, 0],
      ["SAMAANO", "https://fontlibrary.org/font/samaano", "https://fontlibrary.org/assets/fonts/samaano/59d26e611ab9c71f769cbe459db86aff/df801e1ab186a70854de5c4a63717f87/Samaano%5Bslnt%2Cwdth%2Cwght%5D.ttf", 700, 0],
      ["Young Serif", "https://fontlibrary.org/font/youngserif", "https://fontlibrary.org/assets/fonts/youngserif/f86f47ba7a24e9794b05a9e8a6d06b54/dbf64b5ff8c5d7187d4b8118792f811e/YoungSerifRegular.otf", 400, 0]
    ],
    "fontsquirrel": [
      ["Fira Sans", "https://www.fontsquirrel.com/fonts/fira-sans", "https://fontlibrary.org/assets/fonts/fira-sans/2bb3cdfc4ee05959be169778ced73de9/9e29124adafe2cc4fc881e7eaed5def6/FiraSansBook.otf", 400, 0],
      ["PT Sans", "https://www.fontsquirrel.com/fonts/pt-sans", "https://fontlibrary.org/assets/fonts/pt-sans/b83b13d23586cf4068111e429f0db137/dd4392e46da08ffb5d099ad7532b24f9/PTSansRegular.ttf", 400, 0],
      ["TeX Gyre Adventor", "https://www.fontsquirrel.com/fonts/TeX-Gyre-Adventor", "https://fontlibrary.org/assets/fonts/tex-gyre-adventor/e30926edb4b41933338d79368a3dca08/61abfb681193c03b899cd27fad39e3d6/TeXGyreAdventorRegular.ttf", 400, 0]
    ],
    "1001fonts": [
      ["Frigg Café", "https://www.1001fonts.com/frigg-cafe-font.html", "https://fontlibrary.org/assets/fonts/frigg-cafe/0fc9e7619a9ab06ed05ff37b5b259b16/0d85289b563f62a68bbe1530e7e2f9ec/FriggCafe-Regular.otf", 400, 0]
    ],
    "dafont": [
      ["Goudy Bookletter 1911", "https://www.dafont.com/goudy-bookletter.font", "https://raw.githubusercontent.com/theleagueof/goudy-bookletter-1911/master/GoudyBookletter1911.otf"]
    ],
    "fontspace": [
      ["Warsaw Gothic", "https://www.fontspace.com/warsaw-gothic-font-f22431", "https://get.fontspace.co/download/font/BnBV/OTEwMzZlN2RiOGViNGMwNzkzMzRiODEzYmEyNzNmOTMub3Rm/WarsawGothic-BnBV.otf"]
    ]
  }
}
