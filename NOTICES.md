# Heritage credits and changes

Heritage is based on [Heirloom at 167eeaea](https://github.com/Jyok1m/heirloom/tree/167eeaea7d5040e4fa85de879a8f714e0def4603), copyright © 2026 Joachim Jasmin. The project continues under the GNU Affero General Public License version 3 only. See the [full license](LICENSE) and [preserved upstream license](application/LICENSE).

## Modified version

The Heritage contributors modified this independent edition from 28 to 30 December 2026. Changes include tree layout and kinship processing, family and pedigree views, Places, hints and citations, bilingual guides, profiles and photo viewing, shared research tasks, correction history, tree review, timeline, local printed text recognition, a batched GraphQL reader, relationship review, GEDCOM handling, accounts and per-tree permissions, passkeys, and a new self-hosted build, backup and recovery system. Heritage retains the application icon and the original authorship notices. The upstream author is not responsible for this edition.

## Printed text

The gallery reader uses [Tesseract.js Core](https://github.com/naptha/tesseract.js-core) 6.1.2 and the compact English and French training files from [tessdata](https://github.com/naptha/tessdata) via `@tesseract.js-data/eng` and `@tesseract.js-data/fra` 1.0.0. The build compresses the WebAssembly engine for local delivery, copies the trained data unchanged and includes the core’s Apache 2.0 license at `/assets/ocr-license.txt`. See the [pinned versions](application/pnpm-lock.yaml) and [build recipe](application/apps/heritage-app/vite.config.ts).

## Maps

The local map adapts [GeoNames](https://www.geonames.org/) under [Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/) and public-domain [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) data. The bundled index also adapts the [Canadian Geographical Names Database](https://natural-resources.canada.ca/maps-tools-publications/maps/geographical-names-canada/download-geographical-names-data), the [Index of Place Names for Great Britain](https://geoportal.statistics.gov.uk/datasets/208d9884575647c29f0dd5a1184e711a/about) and the [U.S. Census Bureau Gazetteer](https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html). Contains information licensed under the [Open Government Licence – Canada](https://open.canada.ca/en/open-government-licence-canada). Source: Office for National Statistics licensed under the [Open Government Licence v.3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/). Contains OS data © Crown copyright and database right 2024. Historic County Borders Project.

The [Places notes](application/apps/heritage-app/src/components/tree2d/places/README.md) explain filtering, projection, labels, simplification, credits and reproduction. Preserve the in-app attribution and these notices with the datasets.

## Photographs and examples

The following photographs are included under the [Unsplash License](https://unsplash.com/license). The application serves local WebP copies and uses responsive crops. The covers identify collections. They make no claim about a person’s home or an event location.

| Use | Photograph |
| --- | --- |
| Tree cover and account welcome screen | [Morning sun through the trees by Simon Wilkes](https://unsplash.com/photos/green-tree-on-green-grass-field-during-daytime-py3Uw1QbK6A) |
| Tree cover | [Loch Shiel by Dianne Hines](https://unsplash.com/photos/lone-tree-on-a-small-island-in-a-calm-lake-NRByNPrwbT0) |
| Practice invitation | [Camera and letters by Noha Badawi](https://unsplash.com/photos/vintage-camera-and-old-letters-on-a-wooden-table-cTLtj39gfdg) |
| Local gallery example | [Harbour at sunset by Simone Muzzi](https://unsplash.com/photos/boats-in-a-harbor-at-sunset-with-dramatic-clouds-A_qM8BNczA8) |
| Local gallery example | [Barn at sunset by Tandem X Visuals](https://unsplash.com/photos/red-and-gray-barn-on-green-grass-field-during-sunset-IaXHYaZWv6c) |

The [local preview](tests/preview/README.md) and documentation use a fictional family, nine AI-generated adult portraits, invented captions and a sample postcard. The gallery and portrait fixtures stay outside the application build. The [Kin project](https://github.com/thaske/kin) informed the product design. No Kin code, screenshots or other assets are bundled.

## Distribution

Keep the **Source code** download accessible to every user of a modified network installation. Heritage builds `/heritage-source.tar.gz` from the [release file list](release-files.txt) and includes it in the web image. Include your changes, scripts needed to build and run them, the license, notices and modification dates. See [AGPL section 13](https://www.gnu.org/licenses/agpl-3.0.en.html#section13).

Dependencies and artwork retain their respective licenses. See the [application lockfile](application/pnpm-lock.yaml), [browser test dependencies](package-lock.json), [research workspace dependencies](mcp/package-lock.json), and the [web](application/apps/heritage-app/Dockerfile), [API](application/apps/heritage-api/Dockerfile) and [database](deploy/Dockerfile) image recipes. Preserve applicable third-party notices if redistributing builds. Private records, uploads, accounts, settings and backups are outside this distribution.
