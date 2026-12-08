// The word lists for the send-a-code proof, chosen to read as ordinary personal mail, and the matching
// rules: case and accents ignored, the four words whole and in order, and a limit on how many list words
// one message holds.
import { randomInt } from 'node:crypto';

export type SentCodeLanguage = 'en' | 'es';
export const WORD_COUNT = 4;

export const WORD_CATEGORIES = ['mixed', 'shopping', 'meals', 'plans', 'workday', 'home', 'trip'] as const;
export type WordCategory = (typeof WORD_CATEGORIES)[number];
type ListCategory = Exclude<WordCategory, 'mixed'>;
const LIST_CATEGORIES: readonly ListCategory[] = ['shopping', 'meals', 'plans', 'workday', 'home', 'trip'];

const EN: Record<ListCategory, string> = {
  shopping: `
apples bananas oranges lemons limes grapes pears peaches plums cherries blueberries raspberries mangoes
pineapple kiwis melon watermelon cantaloupe apricots nectarines figs dates avocados tangerines clementines
grapefruit pomegranate cranberries coconut papaya raisins prunes plantains guava lychees persimmons rhubarb
carrots potatoes onions garlic tomatoes cucumbers lettuce romaine spinach kale broccoli cauliflower cabbage
celery peppers zucchini eggplant mushrooms corn peas beans asparagus leeks shallots radishes beets turnips
parsnips squash pumpkin artichokes arugula cilantro parsley basil mint ginger scallions sprouts yams okra
fennel watercress endive chiles jalapenos poblanos tomatillos jicama horseradish milk butter cheese yogurt
cream eggs mozzarella cheddar parmesan feta ricotta brie gouda camembert halloumi kefir ghee margarine
bread bagels rolls tortillas muffins croissants baguette crackers pita buns donuts naan chicken beef pork
turkey ham bacon sausages salmon tuna shrimp cod sardines steak lamb tilapia anchovies salami prosciutto
pepperoni chorizo pastrami tofu tempeh kimchi rice pasta penne fusilli linguine orzo noodles flour sugar
salt oil vinegar honey jam marmalade peanuts almonds walnuts cashews pecans pistachios hazelnuts oats
oatmeal muesli cereal granola lentils chickpeas quinoa couscous barley polenta bulgur ketchup mustard
mayonnaise salsa relish chutney olives pickles cinnamon paprika oregano cumin nutmeg vanilla cocoa
chocolate coffee espresso decaf tea chamomile juice soda lemonade kombucha broth yeast cornstarch
breadcrumbs popcorn pretzels chips cookies candy gum seeds sesame chia syrup molasses tahini hummus pesto
sriracha wasabi applesauce sprinkles creamer wine beer seltzer soap shampoo conditioner toothpaste floss
mouthwash deodorant razors tissues napkins sponges detergent bleach softener foil parchment batteries
candles matches tape glue wipes diapers lotion vitamins aspirin ibuprofen bandages lozenges straws charcoal
kibble birdseed
berries currants honeydew chard collards edamame habaneros lemongrass rutabaga thyme rosemary dill chives
sage tarragon turmeric cloves cardamom allspice coriander saffron cayenne peppercorns buttermilk
provolone gruyere mascarpone paneer manchego pecorino burrata veal duck crab lobster mussels clams
scallops oysters trout halibut haddock mackerel catfish crawfish lox drumsticks thighs fillets tenderloin
sirloin ribeye bratwurst kielbasa venison meat sourdough brioche ciabatta focaccia flatbread rye pastries
biscotti semolina cornmeal farro millet buckwheat rigatoni farfalle vermicelli rotini hoisin miso capers
sauerkraut gherkins dressing marinade vinaigrette frosting caramel shortening lard gelatin stevia agave
water eggnog matcha sherbet jerky croutons breadsticks bouillon seaweed nori wafers toffee licorice
jellybeans fruit veggies greens herbs spices litter treats formula toothpicks skewers lighters balloons
hairspray tweezers sanitizer loofah rags
`,
  meals: `
lasagna spaghetti risotto ravioli tortellini gnocchi carbonara bolognese alfredo marinara primavera
macaroni pizza calzone tacos burritos enchiladas fajitas quesadillas nachos tamales chili pozole tostadas
empanadas ceviche carnitas barbacoa birria cochinita mole chilaquiles pupusas arepas sopes gorditas flautas
taquitos tortas migas elote menudo paella gazpacho tapas curry biryani korma vindaloo masala tandoori saag
dal samosas pakoras dosa paratha teriyaki yakitori katsu sushi ramen udon tempura gyoza dumplings wontons
pho bulgogi bibimbap hotpot poke satay laksa congee falafel shawarma kebabs kofta moussaka souvlaki gyros
tabbouleh shakshuka pilaf tagine jollof feijoada picadillo goulash schnitzel stroganoff pierogi borscht
latkes blintzes brisket meatloaf meatballs casserole chowder bisque minestrone stew soup roast burgers
sliders sandwiches panini wraps salad coleslaw bruschetta antipasto caprese omelet frittata quiche
pancakes waffles crepes flapjacks porridge grits hashbrowns smoothies pudding custard brownies cupcakes
cheesecake tiramisu flan cobbler crumble pie tart scones biscuits cornbread gravy stuffing jambalaya gumbo
ribs wings nuggets fries fondue raclette ratatouille cassoulet croquettes fritters spanakopita baklava
churros sopapillas gelato sorbet parfait trifle eclairs
toast crumpets popovers blini hotcakes scramble cutlets tenders rotisserie chops piccata cacciatore
parmigiana scampi calamari fricassee tikka massaman bento sashimi nigiri yakisoba sukiyaki teppanyaki
soba onigiri potstickers bao adobo lumpia rendang fattoush mezze dolmas kibbeh tzatziki cannelloni
manicotti arancini panzanella carpaccio fettuccine pappardelle arrabbiata ragu porchetta crostini
cioppino souffle galette gratin confit terrine rosti spaetzle strudel paprikash smorgasbord mash
fishcakes potpie hushpuppies succotash clambake cheesesteak hoagies melts stromboli chalupas chimichanga
guacamole tostones churrasco poutine patties roti chapati raita canapes charcuterie crudites appetizers
entrees leftovers takeout dessert cake fudge mousse sundaes milkshakes shortcake cannoli macaroons
madeleines meringue pavlova beignets crullers blondies pralines truffles smores turnovers halva mochi
brittle torte streusel gingerbread shortbread fruitcake compote ziti hotdogs etouffee granita affogato
kippers tagliatelle
`,
  plans: `
dentist doctor vet haircut barber salon pharmacy library gym yoga pilates swimming soccer tennis
basketball baseball hockey softball volleyball karate judo taekwondo ballet dance choir recital rehearsal
concert theater museum zoo aquarium picnic barbecue brunch dinner breakfast birthday wedding graduation
anniversary playdate sleepover pickup dropoff school daycare tutoring homework bowling karaoke trivia
bingo chess hiking biking fishing golf climbing running jogging marathon race parade festival fair
carnival circus movie cinema opera ballgame tournament practice tryouts lesson piano guitar violin drums
cello flute trumpet saxophone ukulele scouts camp skating sledding surfing sailing rowing cycling zumba
aerobics boxing wrestling gymnastics archery badminton pingpong pickleball frisbee lacrosse rugby cricket
darts billiards poker checkup physio optometrist massage manicure pedicure facial tailor cleaners
mechanic carwash tires bank grandma grandpa mom dad aunt uncle cousins nephew niece neighbors babysitter
nanny kids friends sister brother tonight tomorrow weekend morning afternoon evening noon visit park mall
market stadium cafe diner restaurant groomer kennel stylist hairdresser alterations optician storytime
cheer skatepark walking bootcamp kickboxing bouldering racquetball handball dodgeball kickball netball
triathlon rodeo riding curling minigolf trampoline arcade quiz art pottery drawing knitting sewing
crochet quilting baking cooking crafts origami photography drama improv robotics math reading spelling
orchestra band harp clarinet trombone oboe banjo mandolin accordion harmonica singing tango ballroom jazz
prom homecoming gala banquet celebration cookout bonfire fireworks hayride orchard farm musical symphony
matinee planetarium gallery playground pool arena rink bookstore supermarket florist butcher deli bistro
waterpark grandkids granny nana papa mum parents family stepdad stepmom twins baby toddler son daughter
grandson roommate guests relatives puppy today midday sunrise sunset dawn dusk lunchtime bedtime naptime
bathtime playtime summer winter autumn spring errands outing preschool college driving auditions
scrimmage playoffs finals league birding stargazing sauna carousel magician pinata supper
`,
  workday: `
commute carpool traffic detour gridlock potholes crosswalk sidewalk pedestrian overpass underpass tunnel
roundabout junction stoplight shortcut transit turnstile escalator cab valet meter gas fuel pump
expressway windshield wipers scraper antifreeze snowplow headlights seatbelt backseat passenger rideshare
lift motorcycle minivan truck brakes carport pedals kickstand spokes reflector handlebars playlist
podcast audiobook radio album newspaper newsstand paperback sudoku comics stroll aisle lunch lunchbox
break cafeteria vending kiosk buffet lounge courtyard rooftop tray bottle tumbler cup lid jug pitcher
carafe teapot fork spoon spork chopsticks ladle tongs platter latte cappuccino mocha americano macchiato
frappe chai barista caffeine protein cola slice condiments menu dip popsicles waterfront uniform scrubs
apron smock coveralls jumpsuit hairnet badge lanyard locker cubby necktie bowtie suspenders undershirt
chinos flannel denim corduroy wool cotton overcoat puffer sunhat shades galoshes stockings shoes clothes
outfit garment steamer wrinkles hem zipper buttons gear wristband sweatband treadmill elliptical weights
dumbbells kettlebell barbell cardio squats lunges crunches planks burpees laps stretching mat shaker
pedometer potluck farewell goodbye congrats gathering buddy card gift bouquet flowers streamers confetti
banner garland ribbon centerpiece scrapbook costume surprise goodies sweets charades foosball solitaire
checkers dominoes hobby groceries laundromat curbside chores dog leash crate pacifier midnight daybreak
daylight nightfall sundown twilight daytime nighttime weekday weeknight midweek alarm snooze weather rain
drizzle downpour snow flurries sleet slush hail fog breeze lightning overcast humidity sunshine puddles
blizzard
`,
  home: `
laundry dishes vacuuming dusting mopping sweeping ironing folding recycling compost gutters lightbulb
faucet sink drain toilet shower bathtub tiles grout caulk paint painting shelves curtains blinds windows
hinges doorbell thermostat furnace boiler heater radiator fireplace firewood chimney garage attic basement
closet pantry porch deck patio fence gate driveway lawn mowing weeding pruning raking hedges shrubs roses
tulips seedlings planters succulents houseplants ivy mulch soil weeds leaves hose sprinkler rake trowel
wheelbarrow toolbox drill hammer nails screws wrench pliers sandpaper varnish primer brushes rollers tarp
putty fridge freezer oven stove microwave dishwasher washer dryer vacuum blender toaster mattress pillows
sheets blankets duvet rugs carpet sofa couch cushions bookshelf drawers dresser wardrobe mirror frames
clutter garbage trash bins plumber electrician handyman roofer painter repairs leak mold filters vents
ducts baseboards drywall plaster shingles siding insulation doormat hooks brackets outlets switches fuses
grill birdfeeder screens awning shutters railing stairs banister upholstery slipcovers linens hamper
baskets hangers boxes storage
scrubbing polishing tidying declutter shoveling watering digging trimming decorating sorting mending
defrosting kitchen bathroom bedroom hallway nursery study mudroom playroom shed greenhouse balcony
terrace yard garden foyer cellar floors walls ceiling doors cupboards cabinets counters knobs skylight
pipes mantel wallpaper windowsill wiring kettle mixer coffeemaker lamps fans chandelier cutlery
silverware utensils mugs plates bowls jars tablecloth colander coasters placemats table chairs crib
nightstand armchair recliner bench futon highchair playpen comforter quilt pillowcases bedding headboard
drapes trellis gazebo flowerbeds daffodils daisies lilies peonies lavender sunflowers ferns trees bushes
gravel bricks pond fertilizer branches lawnmower shears ladder firepit birdbath geraniums orchids
hydrangeas cactus kindling fountain carpenter landscaper locksmith builder housekeeper movers cracks rust
stains scratches termites ants mice wasps mildew cobwebs lint screwdriver chisel clamps mallet bolts
lumber plywood broom dustpan bucket plunger sealant artwork clocks junk
`,
  trip: `
passport tickets charger adapter headphones earbuds sunglasses sunscreen swimsuit goggles flipflops sandals
sneakers boots slippers pajamas socks underwear shorts jeans leggings sweater hoodie jacket raincoat
umbrella scarf gloves beanie hat belt dress skirt shirts blouse cardigan vest poncho parka mittens earmuffs
thermals sweatpants tracksuit overalls sundress tuxedo heels loafers clogs jewelry earrings necklace
bracelet toothbrush toiletries comb hairbrush hairdryer makeup perfume cologne moisturizer lipstick snacks
backpack suitcase duffel luggage earplugs camera tripod binoculars maps guidebook phrasebook sketchbook
novel magazines crossword puzzles laptop tablet wallet keys itinerary hotel hostel motel cabin cottage
lodge chalet tent campsite lantern flashlight compass cooler thermos canteen hammock snorkel flippers
wetsuit surfboard skis snowboard helmet lifejacket towel airport train ferry cruise flight taxi shuttle bus
subway metro beach mountains lake island camping resort spa vineyard souvenirs stroller stickers kayak
canoe paddle trail roadtrip repellent aloe medicine
tops pants trousers khakis slacks blazer polos turtleneck jumper pullover fleece windbreaker anorak coat
shawl sarong robe nightgown onesie trunks sweatshirt tights caps visor bandana headband scrunchies watch
purse handbag tote satchel daypack rucksack bags flats cleats insoles shoelaces mascara eyeliner clippers
glasses headlamp cables padlock books journal diary notebook toys crayons kite paddleboard parasol
snowshoes reservation booking timetable plane boat car van motorhome trailer scooter moped tram streetcar
gondola railway station layover stopover baggage highway freeway parking inn bungalow villa condo ranch
farmhouse cabana marina harbor pier boardwalk promenade lighthouse coast shore seaside bay cove lagoon
reef dunes cliffs canyon forest woods jungle waterfall glacier volcano geyser valley meadow river creek
caves hills countryside village city downtown castle palace ruins pyramids monument landmarks plaza
safari vacation getaway honeymoon holiday sightseeing tour excursion scuba ziplining rafting tubing
kimono wellies moccasins cufflinks handwarmers trolley bicycle pouch tunic atlas oasis prairie rapids
catamaran guesthouse suite airline chairlift
`,
};

const ES: Record<ListCategory, string> = {
  shopping: `
manzanas plátanos bananas naranjas limones uvas peras duraznos ciruelas cerezas fresas frutillas moras
arándanos mangos piñas kiwis melones sandías papayas guayabas cocos higos dátiles aguacates paltas
mandarinas toronjas pomelos granadas pasas maracuyá zanahorias papas cebollas ajo tomates jitomates pepinos
lechuga espinacas acelgas brócoli coliflor repollo apio pimientos calabacines berenjenas champiñones
hongos elotes choclos arvejas chícharos guisantes frijoles ejotes puerros rábanos betabel remolachas nabos
calabaza chayotes cilantro perejil albahaca hierbabuena jengibre cebollines chiles nopales yuca camotes
batatas alcachofas espárragos jícama tomatillos leche mantequilla queso yogur crema huevos requesón
margarina panela pan bolillos tortillas galletas medialunas panecillos teleras conchas donas magdalenas
bizcochos pollo carne cerdo pavo jamón tocino salchichas chorizo salmón atún camarones bacalao sardinas
bistec costillas pescado mariscos longaniza mortadela chuletas pechugas tofu arroz pasta fideos harina
azúcar sal pimienta aceite vinagre miel mermelada cacahuates maní almendras nueces avena cereal granola
lentejas garbanzos quinoa cátsup mostaza mayonesa salsa aceitunas pepinillos canela orégano comino vainilla
chocolate café jugo refresco agua limonada caldo levadura palomitas papitas dulces chicles semillas
ajonjolí chía maicena consomé cajeta piloncillo gelatina cerveza vino jabón champú desodorante servilletas
pañuelos esponjas detergente cloro lejía suavizante aluminio pilas velas cerillos fósforos cinta pegamento
toallitas pañales vitaminas aspirinas curitas algodón bolsas trapos alpiste enjuague
frambuesas zarzamoras nectarinas chabacanos melocotones limas lichis pitahayas carambolas guanábanas
mameyes membrillo tamarindo rúcula berros endivias col habas alubias patatas zapallo brotes hinojo romero
tomillo laurel eneldo menta cúrcuma azafrán achiote pimentón nata kéfir parmesano manchego ricota
quesillo hogaza rosquillas obleas barquillos res ternera cordero filetes muslos panceta salami cecina
merluza trucha corvina tilapia lenguado pulpo langostinos anchoas cangrejo bicarbonato endulzante
pistachos avellanas castañas linaza cacao aderezo soya jalea manteca cubitos jalapeños chipotles
alcaparras encurtidos latas bombones caramelos malvaviscos paletas gomitas barritas totopos frituras
gaseosa horchata manzanilla infusiones hielo naranjada néctar verduras frutas legumbres embutidos lácteos
congelados dentífrico hisopos talco gel papel rasuradoras biberones acetona esmalte tinte bálsamo fibras
estropajo limpiador multiusos insecticida ambientador cera vasos encendedor carbón palillos polenta
sémola cuscús amaranto maíz ñame malanga chalotas setas masa tapioca almíbar colorantes especias
condimentos piñones salvado cebada centeno melaza
`,
  meals: `
lasaña espaguetis risotto ravioles tortellini ñoquis carbonara macarrones canelones pizza calzone tacos
burritos enchiladas entomatadas fajitas quesadillas nachos tamales pozole tostadas empanadas ceviche
carnitas barbacoa mole chilaquiles pupusas arepas paella gazpacho salmorejo tapas pinchos montaditos
bocadillos curry sushi ramen tempura teriyaki yakisoba chaufa falafel shawarma gulash estofado guiso cocido
puchero potaje sopa albóndigas milanesas croquetas pisto fabada salpicón picadillo sancocho ajiaco locro
humitas chalupas sopes gorditas flautas taquitos tlayudas birria cochinita menudo pambazos tortas esquites
molletes asado parrillada choripán anticuchos chicharrón fideuá calamares ensalada ensaladilla sándwiches
panqueques hotcakes crepas migas quiche pastel flan natillas churros buñuelos sopaipillas alfajores
brownies pudín helado licuados batidos atole champurrado mofongo tostones pastelitos tortitas guacamole
puré alitas brochetas fondue escalivada sofrito fricasé feijoada moqueca tiramisú tarta rosca polvorones
turrón mazapán cocadas merengues torrijas lomo
hamburguesa tallarines mondongo carbonada cazuela caldereta boloñesa pesto churrasco escalopes rosbif
pernil tinga adobo lechón salchipapas aguachile mariscada rollitos hummus tabulé waffles malteadas
emparedados canapés entremeses gratinado menestra mousse suflé cuajada compota tartaletas pionono sorbete
granizado mazamorra tequeños patacones postre pipián enmoladas tlacoyos machaca arrachera cabrito
baleadas nacatamales gallopinto alcapurrias mangú congrí cachapas hallacas pachamanca picarones suspiros
tiradito salteñas provoleta matambre chivito sorrentinos escabeche salteado musaca chucrut minestrone
carpaccio sashimi osobuco kebab sobras antojitos trufas budín panqué papilla mixiotes panuchos molotes
memelas cemitas asopao tembleque pandebono silpancho charquicán fainá pastafrola cochinillo chamorro
langosta milhojas bizcochuelo hojaldres volovanes fritada hornado gofres pastelón chipá chimichurri
bechamel vinagreta alioli guarnición refrigerio queque quesabirria choriqueso carapulcra pasticho locrio
chorrillana curanto vigorón taquiza entrecot arrollado gyozas kuchen wantanes discada chilorio salbutes
raspados fritanga huaraches caldillo bienmesabe jericalla encebollado bolón almojábanas chifrijo
mantecadas changua mangonada parihuela pandeyuca cachitos rellenitos majarete marmitako rabas
`,
  plans: `
dentista consulta pediatra oculista peluquería barbería farmacia biblioteca gimnasio yoga pilates
natación fútbol tenis básquetbol béisbol hockey voleibol karate judo taekwondo ballet baile coro recital
ensayo concierto teatro museo zoológico acuario picnic cena desayuno cumpleaños boda graduación
aniversario pijamada posada quinceañera escuela guardería tutorías tarea boliche karaoke trivia lotería
ajedrez senderismo ciclismo pesca golf escalada carrera maratón desfile festival feria carnaval circo
película cine ópera partido torneo práctica lección piano guitarra violín chelo trompeta saxofón ukelele
patinaje esquí surf zumba aeróbicos boxeo lucha gimnasia bádminton pimpón rugby dardos billar póker
chequeo masaje manicura pedicura facial sastrería tintorería autolavado llantas banco abuela abuelo tía
tío hermana hermano sobrina sobrino noche tarde finde visita parque plaza mercado tianguis estadio
cafetería restaurante kínder colegio paseo caminata fiesta verbena tamalada piñata cita clases vacaciones
excursión softbol pádel frontón balonmano atletismo esgrima remo buceo equitación triatlón taichí danza
bachata cumbia tango flamenco folclore trote ciclovía bicicleta patineta bolos minigolf acrobacia
trampolín rapel canotaje montañismo parapente tirolesa dominó bingo videojuegos juegos música canto
solfeo batería acordeón arpa clarinete trombón marimba tambores orquesta banda mariachi dibujo cerámica
costura tejido bordado fotografía repostería idiomas inglés francés lectura robótica exposición galería
planetario granja safari kermés bazar función estreno musical comedia títeres magia concurso olimpiada
competencia campeonato liga audición serenata recorrido campamento autocinema carrusel tobogán columpios
veterinaria estética salón lavandería zapatería ferretería papelería librería panadería pescadería
frutería verdulería florería juguetería heladería pastelería pizzería taquería súper tienda centro óptica
ortodoncia gasolinera cancha alberca pista club auditorio ludoteca fonda alameda kiosco primaria
secundaria universidad recreo examen útiles spa uñas peinado mandados compras comida merienda mañana
mediodía madrugada amanecer atardecer anochecer temprano hoy semana puente feriado festivo verano
invierno primavera otoño prima primo suegra suegro cuñada cuñado nuera yerno nieta nieto bisabuela
bisabuelo hija hijo bebé esposa esposo novia novio pareja familia mascota perro gato vecina vecino amiga
amigo
`,
  workday: `
lonchera almuerzo convivio despedida aventón atasco peaje tráfico tránsito transporte trayecto tramo
semáforo glorieta rotonda atajo desvío bache placas parabrisas neumático frenos bocina grúa cadena pedal
manubrio parche luces elevador esquina túnel curva rampa capó embrague palanca radio periódico ida salida
despertador caseta retrovisor estéreo parada gentío capuchino expreso frappé tisana soda bebida
expendedora dispensador bidón tetera tentempié golosina porción ración rebanada trozo mordisco menú bufé
descanso receso pausa siesta hambre respiro chispas uniforme mandil gafete casillero delantal overol
corbata saco cordón morral redecilla careta repuesto tirantes hebilla botón alfiler hilo aguja dedal
afeitadora espuma trenza coleta capucha almidón gamuza zuecos calzado cremallera perchero rubor tarjeta
regalo obsequio intercambio globos serpentinas confeti guirnalda celebración reencuentro bienvenida
banquete tertulia dedicatoria ramo sorpresa álbum detalle envolver moño listón postal disfraz máscara
felicitar desechables vajilla trofeo medalla raqueta dorsal homenaje letrero gala coreografía brillantina
broma abarrotes fila probador suela betún afinación alineación cejas pestañas flequillo mechas pesas
mancuernas rutina sentadillas flexiones abdominales elíptica vapor entrenar estirar zancadas serie
temporada capítulo episodio documental noticiero caricaturas historieta espectáculo consola baraja
origami macramé caligrafía poesía burbujas frío lluvia neblina bruma chubasco nublado charco lodo clima
viento tormenta bochorno ayer rato pronto prisa sueño desvelo chupete babero crayones
`,
  home: `
barrer trapear planchar aspirar sacudir lavar tender doblar regar podar pintar limpiar ordenar reciclar
platos ropa basura reciclaje composta canaletas focos bombillas grifo fregadero lavabo desagüe inodoro
regadera ducha tina azulejos pintura estantes repisas cortinas persianas ventanas bisagras timbre
termostato calentador caldera radiador chimenea leña garaje cochera ático sótano clóset alacena despensa
porche terraza patio cerca reja portón jardín césped pasto macetas rosas tulipanes plantas manguera aspersor
rastrillo pala carretilla escalera taladro martillo clavos tornillos pinzas lija barniz brochas rodillos
lona masilla refri nevera congelador horno estufa microondas lavaplatos lavadora secadora aspiradora
licuadora tostador colchón almohadas sábanas cobijas edredón tapetes alfombra sofá sillón cojines librero
cajones cómoda ropero espejo marcos plomero goteras humedad moho fugas tuberías filtros ventilador enchufes
apagadores fusibles mosquiteros toldo barandal escalones canastas ganchos cajas trastes trapeador
escoba recogedor cubeta abono tierra hojas maleza
secar guardar acomodar colgar desempolvar pulir desinfectar destapar arreglar reparar fumigar desyerbar
fertilizar sembrar trasplantar recortar cavar vaciar remojar coser empapelar tapizar remendar cocina sala
comedor recámara dormitorio habitación cuarto baño pasillo estudio lavadero azotea balcón huerto entrada
tendedero vestidor techo pisos paredes puertas tejas acera cisterna drenaje coladera tapón manijas
cerradura candado cerrojo interruptor cafetera batidora freidora arrocera extractor parrilla calefacción
televisor alarma detector extintor mesa sillas taburete cama litera cuna mesita baúl mecedora colcha
manteles felpudo floreros jarrones cuadros adornos zapatera tazas cubiertos cucharas tenedores ollas
sartenes recipientes frascos bandejas jarras espátula abrelatas desarmador serrucho brocas tuercas
silicona alicates azadón tijeras podadora cortacésped balde cemento yeso madera ladrillos piedras alambre
plástico cartón grietas manchas plagas cucarachas hormigas ratones termitas polillas mosquitos telarañas
sarro apagón arbustos árboles setos enredadera helechos cactus suculentas orquídeas girasoles geranios
lavanda jazmín bugambilia hortensias claveles violetas pinos palmeras estanque fuente pajarera comedero
invernadero arenero jaula pecera correa cesto franela plumero
`,
  trip: `
pasaporte boletos cargador adaptador audífonos auriculares lentes gafas bloqueador bañador chanclas
sandalias zapatillas botas pantuflas pijama calcetines shorts jeans mallas suéter sudadera chamarra chaqueta
impermeable paraguas sombrilla bufanda guantes gorro gorra sombrero cinturón vestido falda camisas blusa
chaleco poncho rebozo pareo joyas aretes collar pulsera cepillo peine maquillaje perfume loción botiquín
medicinas repelente botanas mochila maleta equipaje valija cámara trípode binoculares mapa guía novela
revistas crucigramas laptop tableta cartera llaves itinerario hotel hostal cabaña linterna lámpara brújula
hielera termo cantimplora hamaca aletas tabla casco salvavidas toalla aeropuerto tren ferri crucero
vuelo taxi autobús camión metro playa montaña lago isla acampar balneario viñedo recuerdos carriola kayak
canoa sendero lancha muelle bahía volcán cascada pirámides ruinas castillo catedral pasaje
pantalones camisetas playeras abrigo gabardina bermudas medias traje camisón bata túnica pañoleta chal
boina visera orejeras botines mocasines tacones zapatos alpargatas reloj anillo broche estuche funda
neceser riñonera cangurera etiquetas antifaz audiolibro libros cuaderno diario acuarelas peluche juguetes
manta frazada conjunto huipil guayabera sarape bandana bolso abanico cortaúñas pasadores diadema
bronceador humectante labial rímel delineador sábila reserva folleto avión aerolínea escala terminal
andén estación vagón camarote barco velero yate catamarán bote balsa teleférico tranvía coche auto
camioneta moto carretera autopista ruta camino kilómetros cajuela asiento ventanilla abordaje despegue
aterrizaje albergue apartamento recepción piscina sauna carpa colchoneta farol fogata cuerda arnés
bastones silbato camastro flotador inflables esnórquel neopreno botella prismáticos telescopio selva
bosque desierto río laguna costa arrecife manglar cenote cueva glaciar valle cerro sierra cordillera
pradera mirador malecón puerto ciudad aldea rancho finca termas dunas acantilado faro península cima
nieve mar océano olas arena caracoles sol estrellas orilla vereda monumentos murallas artesanías
atracciones taquilla viaje travesía gira escapada aventura hospedaje alojamiento llegada regreso
portabebés pañalera diccionario trineo cometa pelota
`,
};

export function tokenize(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .split(/\P{L}+/u)
    .filter((t) => t !== '');
}

const tokenOf = (word: string) => tokenize(word).join('');

function parseList(text: string): readonly string[] {
  return Object.freeze([...new Set(text.split(/\s+/).filter((w) => w !== ''))]);
}

function listsFor(source: Record<ListCategory, string>): Readonly<Record<WordCategory, readonly string[]>> {
  const lists = Object.fromEntries(LIST_CATEGORIES.map((c) => [c, parseList(source[c])])) as Record<ListCategory, readonly string[]>;
  return Object.freeze({ ...lists, mixed: Object.freeze(LIST_CATEGORIES.flatMap((c) => lists[c])) });
}

export const CATEGORY_LISTS: Readonly<Record<SentCodeLanguage, Readonly<Record<WordCategory, readonly string[]>>>> = Object.freeze({
  en: listsFor(EN),
  es: listsFor(ES),
});

export const WORD_LISTS: Readonly<Record<SentCodeLanguage, readonly string[]>> = Object.freeze({
  en: CATEGORY_LISTS.en.mixed,
  es: CATEGORY_LISTS.es.mixed,
});

// Words are drawn with a cryptographic random number generator.
export function generateWord(lang: SentCodeLanguage, category: WordCategory, avoid: readonly string[] = []): string {
  const list = CATEGORY_LISTS[lang][category];
  const taken = new Set(avoid.map(tokenOf));
  for (;;) {
    const word = list[randomInt(list.length)]!;
    if (!taken.has(tokenOf(word))) return word;
  }
}

export function generateWords(lang: SentCodeLanguage, category: WordCategory = 'mixed'): string[] {
  const words: string[] = [];
  while (words.length < WORD_COUNT) words.push(generateWord(lang, category, words));
  return words;
}

// A message is refused when its chance of fitting a set of words it was not written for is over 1 in
// 30,000.
export const MAX_FIT_CHANCE = 1 / 30_000;

interface GuardList {
  tokens: ReadonlySet<string>;
}

const GUARD_LISTS: readonly GuardList[] = Object.values(CATEGORY_LISTS).flatMap((byCategory) =>
  WORD_CATEGORIES.map((c) => ({ tokens: new Set(byCategory[c].map(tokenOf)) })),
);
const ALL_TOKENS: GuardList = { tokens: new Set(GUARD_LISTS.flatMap((l) => [...l.tokens])) };

export function fitChance(tokens: readonly string[], words: readonly string[], draws: readonly number[]): number {
  const held = new Set(tokens);
  const share = (list: GuardList) => {
    let count = 0;
    for (const t of list.tokens) if (held.has(t)) count += 1;
    return count / list.tokens.size;
  };
  let chance = 1;
  words.forEach((word, i) => {
    const t = tokenOf(word);
    const lists = GUARD_LISTS.filter((l) => l.tokens.has(t));
    const s = lists.length === 0 ? share(ALL_TOKENS) : Math.max(...lists.map(share));
    chance *= Math.min(1, s * Math.max(1, draws[i] ?? 1));
  });
  return chance;
}

export function containsWordsInOrder(tokens: readonly string[], words: readonly string[]): boolean {
  const wanted = words.map(tokenOf);
  let next = 0;
  for (const t of tokens) {
    if (t === wanted[next]) next += 1;
    if (next === wanted.length) return true;
  }
  return wanted.length === 0;
}
