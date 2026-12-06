# Independent shoreline patches

Mapmaker uses these GSHHG land polygons inside small source windows. They supply shoreline detail for the Turkish straits, Corfu Strait, and Bermuda. Each Europe preset entry pins its cropped file by SHA-256.

Source version GSHHG 2.3.7, full-resolution level 1 land. GSHHG is maintained by Paul Wessel and Walter H. F. Smith and is distributed under LGPL-3.0-or-later. The license and notice are included in [licenses](licenses/). [GSHHG homepage](https://www.soest.hawaii.edu/pwessel/gshhg/)

Recreate the patches with GDAL 3.10.3. The ZIP SHA-256 is `8dbbe7e071e77e9e75f2d639239099ebca8d5c16d6a07df8169729d49f15cf41`.

```sh
curl -fLO https://www.soest.hawaii.edu/pwessel/gshhg/gshhg-shp-2.3.7.zip
input=/vsizip/gshhg-shp-2.3.7.zip/GSHHS_shp/f/GSHHS_f_L1.shp
ogr2ogr -f GeoJSON -clipsrc 26.0 39.9 29.4 41.32 -lco COORDINATE_PRECISION=6 turkish-straits-gshhg-2.3.7.geojson "$input" -select id
ogr2ogr -f GeoJSON -clipsrc -65.0 32.20 -64.60 32.42 -lco COORDINATE_PRECISION=6 bermuda-gshhg-2.3.7.geojson "$input" -select id
ogr2ogr -f GeoJSON -clipsrc 19.65 39.35 20.23 39.87 -lco COORDINATE_PRECISION=6 corfu-strait-gshhg-2.3.7.geojson "$input" -select id
```

The navigation waypoints in the Earth preset were sampled along a connected water path inside the independent shoreline polygons. The engine verifies each reach at working and subcell resolution before any network routes are built.
