# 井冈山事件导览与冻结地形

2026-11-28。当前范围为 H5／PC 的一个事件导览试点。这里保存的是带出处的空间编辑层，不修改将帅底册、人物肖像或原有 `pendingFields`。

## 三类材料分别使用

- `jinggangshan.json`：1928 年 4 月井冈山会师的编辑摘要、人物关联、两处区域观察点、史料与坐标出处。各来源对会师具体日有不同记述，独立保留 `pendingFields: ["exactDay"]`，只显示月份。
- `evidence/osm-place-1.json`、`osm-place-2.json`：OpenStreetMap／Nominatim 返回的当代龙市镇、茨坪行政区地名代表点。它们不是龙江书院或其他旧址的实测坐标，更不是驻地或行军轨迹。数据中的原始地名不改写，前台砻市与今龙市镇的地名表达由编辑层说明。
- `terrain-source.json` 与 `evidence/terrarium-*.png`：两张原始 Terrarium 高程瓦片、上游 URL、响应头、取得日期与 SHA-256。`public/spatial/jinggangshan-terrain.json` 当前为可发布的 129×129 采样网格（2026-11-29 从原来同一份 PNG 离线再采样）。

默认地点观察不把两点连接成路线，不赋予它们事件先后顺序。用户选择高程剖面时，可显示两代表点之间的地理测线，并明确标为剖面而非历史行军路线。砻市是会师地区定位；茨坪只是周边区域观察点。地形不含历史道路、植被、建筑、敌我位置或部队运动，不能用来反推具体历史行动。

## 地形数据与采样

原始 PNG 来自 AWS Open Data Registry 所登记的 [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/)，上游维护项目为 [Tilezen / joerd](https://github.com/tilezen/joerd)。

采样范围为 WGS84 经度 113.91—114.22、纬度 26.50—26.78；原始瓦片为 Web Mercator zoom 10、256×256 RGB PNG。按照[官方编码说明](https://github.com/tilezen/joerd/blob/master/docs/formats.md)，海拔（米）由 `R * 256 + G + B / 256 - 32768` 解码。脚本在规则经纬网格上选择最近的原始像素中心，四舍五入至米；数组从北向南逐行、每行从西向东排列。

原像素在区域中心约 136.6 米；2026-11-29 的显示网格由65×65调整为129×129，间距约241.0—243.5米，以保留原PNG中更多已存在的采样。来源仍是同一份冻结PNG，没有新增测量，也不表示测量精度变好。实际值、原始取得日期与本次派生日期分别由输出 `sourceMeta` 记录。瓦片响应的 Last-Modified 为2017年，这不代表地形测量年份。上游文档将该纬度、该缩放层级的中国陆地区域列为SRTM覆盖；两张响应均未包含 `X-Imagery-Sources`，因此没有断言每个像素的具体原始测量文件。旧验收文档中的65×65与4225点是相应版本快照，不改写为本轮采样数。

## 高程剖面与派生数字

`src/services/terrainGeometry.ts` 的 `getTerrainProfile` 在两坐标之间作局部经纬直线采样，由同一网格双线性插值高程，返回0—1进度、经纬度、距起点的近似球面距离、海拔、剖面最低／最高和沿采样线的累计升降。默认101点的数量是分析显示的取样选择，不是101个实测位置；累计升降也会随取样密度与DEM而变，不能当作实际道路爬升。

`haversineDistanceKm` 使用平均地球半径作球面近似，单位公里。两代表点之间的剖面不是可通行路线，不估算行程时间，不据高程差或山脊推出历史行动的原因；地点高程仅是该代表坐标处的网格插值，不称旧址实测海拔。派生数字及其输入哈希记录在 `data/testing/terrain-exploration.json`，离线验证使用独立可手算的斜面和山脊例子检查端点、单位与累计升降守恒。

普通生成、浏览与检查全部离线，不使用 `.cache`，不申请第三方实时地图密钥：

```sh
.venv/bin/python scripts/prepare_terrain.py
.venv/bin/python scripts/prepare_terrain.py --check
```

只有显式 `--refresh` 才联网下载登记的两张 PNG，正常验证 TLS，遇拒绝、限流或错误即停止。刷新后还需人工检查来源变化并更新 `jinggangshan.json` 中发布 JSON 的 SHA-256。不能通过删去哈希检查或捏造缺失高程来通过验证。

## 素材许可与署名

**坐标数据**：© OpenStreetMap contributors，采用 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)。公开地图须展示可点击的[署名与许可入口](https://www.openstreetmap.org/copyright)。本目录保留已采用的原始数据，编辑层逐点给出来源对象和输入哈希；不把此许可扩展到历史正文、肖像或地形。

**高程资料**：Mapzen / Tilezen Terrain Tiles；global GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey。上游按各原始数据集分别说明许可和署名，见[官方 attribution 文档](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)。此区域依据上游覆盖说明采用全球高程源，已经标明本项目进行的降采样、取整和显示变换；没有把整个应用素材库归为公共领域，也没有暗示 USGS 认可本项目的历史叙事或修改。

**历史叙事**：独立撰写简短摘要，保留直接史料链接，不发布网页原文。已有专题或背景对事件的介绍不自动作为某位人物参加该事件的新证据。采集与编辑核对不代表史学全量人工审校完成。
