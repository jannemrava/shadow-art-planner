# Shadow Art Planner

Webová aplikace, která z obrázku navrhne rozmístění dřevěných kostek kolem žárovky tak,
aby jejich stín vytvořil siluetu, a připraví šablonu 1:1 (PDF) a řezný seznam.

## Spuštění

Bez instalace a bez serveru: otevři `index.html` v Chrome, Firefoxu nebo Safari.
Vše běží lokálně v prohlížeči, data nikam neodcházejí.

Pokud prohlížeč blokuje skripty ze souboru, stačí libovolný statický server, např.:

```bash
python3 -m http.server 8000
```

## Struktura

| Soubor | Obsah |
|---|---|
| `js/core.js` | Fyzika stínu, polární rozklad, proveditelnost, auto-pozice žárovky, optimalizace (greedy + lokální vylepšení, sloučení výšek, chaos), skóre IoU. Běží ve Web Workeru vytvořeném z Blobu. |
| `js/app.js` | Průvodce v 6 krocích, převod obrázku na masku, náhledy (světlo zap./vyp./překryv), ruční úpravy, exporty. |
| `js/pdf.js` | Vlastní zapisovač PDF a šablona 1:1 rozdělená na A4/A3 s ořezovými značkami a překryvem 10 mm. |
| `js/i18n.js` | Čeština (výchozí) a angličtina. |
| `js/samples.js` | Ukázkové siluety. |

## Model

Stín kvádru z bodového zdroje ve výšce H je konvexní obal půdorysu a průmětu horní stěny
(bod ve výšce h se promítne do vzdálenosti r · H / (H − h)). Měkký stín se počítá
vzorkováním plochy zdroje průměru D (12 vzorků v náhledu, 7 pro skóre). Skóre je IoU
stínu (≥ 50 % vzorků) a cílové masky mimo kruh r_min = patice / 2 + odstup.
„vč. světlých kostek“ je přísnější varianta, kde se horní plochy kostek počítají jako světlé.

## Omezení

- Texty v PDF jsou bez diakritiky (standardní písmo Helvetica, žádné vkládané fonty).
- Genetický algoritmus není; při shodě pod 85 % proběhne místo něj další kolo greedy + lokálního vylepšení.
- 3D pohled (nice-to-have) není.
