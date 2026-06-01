/**
 * =======================================================
 * SG ATM & MALL WebGIS Analysis - Core Logic Controller
 * Uses: Leaflet.js, Chart.js, HTML5 Canvas/SVG, Pure JS
 * =======================================================
 */

document.addEventListener('DOMContentLoaded', () => {
    // 1. GLOBAL VARIABLES & STATE
    let map;
    let boundaryLayer;
    let mallLayerGroup;
    let atmLayerGroup;
    let bufferLayerGroup;

    let singaporeBoundary = null;
    let mallsData = null;
    let atmsData = null;

    // Chart.js instance for Donut Chart
    let donutChartInstance = null;

    // Track the currently selected/enlarged mall marker
    let activeMallMarker = null;

    // Set of covered ATM indices — recalculated on every analysis update
    let coveredAtmIndices = new Set();

    // Keep references to active Leaflet markers to open popups programmatically
    const markerRegistry = {
        atms: {},
        malls: {}
    };

    let currentRadius = 200; // Default buffer radius in meters for walking accessibility

    // DOM Elements
    const radiusValDisplay = document.getElementById('radius-val');
    const bufferSlider = document.getElementById('buffer-slider');
    const statTotalAtm = document.getElementById('stat-total-atm');
    const statTotalMall = document.getElementById('stat-total-mall');
    const statAtmCovered = document.getElementById('stat-atm-covered');
    const statAtmUncovered = document.getElementById('stat-atm-uncovered');
    const labelAtmCovered = document.getElementById('label-atm-covered');
    const coveragePercentage = document.getElementById('coverage-percentage');
    const coverageProgressBar = document.getElementById('coverage-progress');
    const coordsText = document.getElementById('coords-text');
    const searchInput = document.getElementById('search-input');
    const searchResults = document.getElementById('search-results');
    const clearSearchBtn = document.getElementById('clear-search-btn');
    const homeBtn = document.getElementById('home-btn');
    const fullscreenBtn = document.getElementById('fullscreen-btn');

    // Initialize Lucide Icons
    lucide.createIcons();

    // 2. MATHEMATICAL GEODESIC CALCULATION (HAVERSINE FORMULA)
    function haversineDistance(coords1, coords2) {
        const R = 6371e3; // Earth radius in meters
        const lat1 = coords1[1] * Math.PI / 180;
        const lat2 = coords2[1] * Math.PI / 180;
        const deltaLat = (coords2[1] - coords1[1]) * Math.PI / 180;
        const deltaLon = (coords2[0] - coords1[0]) * Math.PI / 180;

        const a = Math.sin(deltaLat / 2) * Math.sin(deltaLat / 2) +
                  Math.cos(lat1) * Math.cos(lat2) *
                  Math.sin(deltaLon / 2) * Math.sin(deltaLon / 2);
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

        return R * c; // Distance in meters
    }

    // 3. INITIALIZE LEAFLET MAP
    function initMap() {
        // Base layers
        const osmStandard = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
            maxZoom: 20
        });

        const cartoDark = L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
            maxZoom: 20
        });

        // Initialize Map focused on Central Singapore coordinates
        map = L.map('map', {
            center: [1.2845, 103.844],
            zoom: 14,
            layers: [osmStandard],
            zoomControl: false
        });

        // Re-add zoom control at top-left
        L.control.zoom({ position: 'topleft' }).addTo(map);

        // Layer Groups
        bufferLayerGroup = L.layerGroup().addTo(map);
        mallLayerGroup = L.layerGroup().addTo(map);
        atmLayerGroup = L.layerGroup().addTo(map);

        // Standard Scale Bar
        L.control.scale({ imperial: false, position: 'bottomright' }).addTo(map);

        // Setup Basemap switch Control
        const baseMaps = {
            "OpenStreetMap (Terang)": osmStandard,
            "CartoDB Dark Matter (Gelap)": cartoDark
        };

        const overlayMaps = {
            "Batas Wilayah Singapore": L.layerGroup(),
            "ATM Layer": atmLayerGroup,
            "Mall Layer": mallLayerGroup,
            "Buffer Area Layer": bufferLayerGroup
        };

        L.control.layers(baseMaps, overlayMaps, {
            position: 'topleft',
            collapsed: true
        }).addTo(map);

        // Hook coordinate HUD updates
        map.on('mousemove', (e) => {
            coordsText.innerHTML = `Lat: <strong>${e.latlng.lat.toFixed(6)}</strong> | Lng: <strong>${e.latlng.lng.toFixed(6)}</strong>`;
        });

        // Reset enlarged Mall marker when popup closes
        map.on('popupclose', (e) => {
            if (activeMallMarker && e.popup._source === activeMallMarker) {
                activeMallMarker.setIcon(createMallIcon(false));
                activeMallMarker = null;
            }
        });
    }

    // 4. CUSTOM PIN MARKERS (DIVICONS)
    function createAtmIcon(isCovered) {
        return L.divIcon({
            className: isCovered ? 'atm-covered-icon' : 'atm-pulsating-icon',
            iconSize: [10, 10],
            iconAnchor: [5, 5]
        });
    }

    function createMallIcon(enlarged = false) {
        const size = enlarged ? 22 : 14;
        const anchor = enlarged ? 11 : 7;
        const shadow = enlarged ? 15 : 8;
        return L.divIcon({
            className: 'mall-custom-marker',
            html: `<div style="
                width: ${size}px;
                height: ${size}px;
                background: var(--accent-yellow);
                border: 2px solid #ffffff;
                clip-path: polygon(50% 0%, 100% 38%, 82% 100%, 18% 100%, 0% 38%);
                box-shadow: 0 0 ${shadow}px var(--accent-yellow);
                transition: all 0.2s cubic-bezier(0.175, 0.885, 0.32, 1.275);
            "></div>`,
            iconSize: [size, size],
            iconAnchor: [anchor, anchor]
        });
    }

    // 5. ASYNC GEODATA FETCH
    async function loadGeoData() {
        try {
            // Load Boundary
            singaporeBoundary = await fetch('batasan wilayah .geojson').then(res => {
                if (!res.ok) throw new Error("Gagal memuat batasan wilayah .geojson");
                return res.json();
            });

            // Load Malls
            mallsData = await fetch('MALL .geojson').then(res => {
                if (!res.ok) throw new Error("Gagal memuat MALL .geojson");
                return res.json();
            });

            // Load ATMs
            atmsData = await fetch('ATM.geojson').then(res => {
                if (!res.ok) throw new Error("Gagal memuat ATM.geojson");
                return res.json();
            });

            // Render Singapore boundary line
            boundaryLayer = L.geoJSON(singaporeBoundary, {
                style: {
                    color: '#00f2fe',
                    weight: 2,
                    dashArray: '6, 6',
                    fillColor: '#0a0f1d',
                    fillOpacity: 0.15
                }
            }).addTo(map);

            // Fit initial map boundaries around loaded Singapore limits
            map.fitBounds(boundaryLayer.getBounds());

            // Build Layer Points
            renderMalls();
            updateAnalysis(); // This also calls renderAtms() internally

        } catch (error) {
            console.error("GIS Data Load Exception:", error);
            alert("Kesalahan memuat dataset spasial. Pastikan file GeoJSON berada di direktori yang sesuai.");
        }
    }

    // 6. RENDER MALLS
    function renderMalls() {
        mallLayerGroup.clearLayers();
        markerRegistry.malls = {};

        mallsData.features.forEach((feature, index) => {
            const coords = feature.geometry.coordinates; // [lng, lat]
            const properties = feature.properties;
            const id = feature.id || `mall-${index}`;
            const mallName = properties.name || "Pusat Perbelanjaan Tanpa Nama";

            // Build address details
            const street = properties["addr:street"] || "";
            const houseNum = properties["addr:housenumber"] || "";
            const location = street ? `${houseNum} ${street}`.trim() : "Lokasi tidak terperinci";

            // Fallback official website search query
            const websiteUrl = properties.website
                ? properties.website
                : `https://www.google.com/search?q=${encodeURIComponent(mallName + ' official website Singapore')}`;

            const gmapsUrl = `https://www.google.com/maps/search/?api=1&query=${coords[1]},${coords[0]}`;
            const routeUrl = `https://www.google.com/maps/dir/?api=1&destination=${coords[1]},${coords[0]}`;

            const popupContent = `
                <div class="gis-popup">
                    <h3 class="mall-pop"><i data-lucide="shopping-bag" style="width: 14px; height: 14px; display: inline-block; vertical-align: middle;"></i> ${mallName}</h3>
                    <p>Alamat: <strong>${location}</strong></p>
                    <p>Koordinat: <strong>${coords[1].toFixed(5)}, ${coords[0].toFixed(5)}</strong></p>
                    
                    <div class="popup-buttons">
                        <a href="${websiteUrl}" target="_blank" class="popup-btn website-btn">
                            🌐 Website Mall
                        </a>
                        <a href="${gmapsUrl}" target="_blank" class="popup-btn maps-btn">
                            📍 Google Maps
                        </a>
                        <a href="${routeUrl}" target="_blank" class="popup-btn route-btn">
                            🧭 Rute ke Mall
                        </a>
                    </div>
                </div>
            `;

            const marker = L.marker([coords[1], coords[0]], {
                icon: createMallIcon(false)
            }).bindPopup(popupContent, { maxWidth: 260 });

            // UX: Enlarging, Zoom and Open Popup on click
            marker.on('click', () => {
                // Shrink previous active marker
                if (activeMallMarker) {
                    activeMallMarker.setIcon(createMallIcon(false));
                }

                // Enlarge current marker
                marker.setIcon(createMallIcon(true));
                activeMallMarker = marker;

                // Zoom to location
                map.setView([coords[1], coords[0]], 17, {
                    animate: true,
                    duration: 1.2
                });

                // Auto open popup
                setTimeout(() => {
                    marker.openPopup();
                    lucide.createIcons();
                }, 100);
            });

            mallLayerGroup.addLayer(marker);
            markerRegistry.malls[id] = {
                marker: marker,
                name: mallName,
                coords: [coords[1], coords[0]],
                type: 'mall',
                properties: properties
            };
        });
    }

    // 7. RENDER ATMS WITH DYNAMIC COLOR CLASSIFICATION
    function renderAtms() {
        atmLayerGroup.clearLayers();
        markerRegistry.atms = {};

        atmsData.features.forEach((feature, index) => {
            const coords = feature.geometry.coordinates; // [lng, lat]
            const properties = feature.properties;
            const id = feature.id || properties["@id"] || `atm-${index}`;

            const operator = properties.operator || properties.brand || "ATM Umum";
            const atmId = properties["@id"] || id;
            const isCovered = coveredAtmIndices.has(index);

            // Dynamic popup content showing current accessibility status
            const popupContent = () => {
                const currentlyCovered = coveredAtmIndices.has(index);
                const statusClass = currentlyCovered ? 'covered' : 'uncovered';
                const statusIcon = currentlyCovered ? 'check-circle' : 'alert-circle';
                const statusText = currentlyCovered
                    ? `Dalam Jangkauan (≤${currentRadius}m)`
                    : `Di Luar Jangkauan (>${currentRadius}m)`;

                return `
                    <div class="gis-popup">
                        <h3 class="atm-pop"><i data-lucide="credit-card" style="width: 14px; height: 14px; display: inline-block; vertical-align: middle;"></i> ATM ${operator}</h3>
                        <p>Koordinat: <strong>${coords[1].toFixed(5)}, ${coords[0].toFixed(5)}</strong></p>
                        <p>Status:</p>
                        <span class="status-badge ${statusClass}">
                            <i data-lucide="${statusIcon}" style="width:12px; height:12px;"></i> ${statusText}
                        </span>
                    </div>
                `;
            };

            const marker = L.marker([coords[1], coords[0]], {
                icon: createAtmIcon(isCovered)
            }).bindPopup(popupContent);

            // Refresh Lucide icons on popup open
            marker.on('popupopen', () => {
                lucide.createIcons();
            });

            atmLayerGroup.addLayer(marker);
            markerRegistry.atms[id] = {
                marker: marker,
                name: `ATM ${operator}`,
                coords: [coords[1], coords[0]],
                type: 'atm',
                index: index,
                properties: properties
            };
        });
    }

    // 8. REAL-TIME GEOSPATIAL ANALYSIS CALCULATIONS
    function updateAnalysis() {
        if (!mallsData || !atmsData) return;

        // 1. Draw transparent circles around Malls
        bufferLayerGroup.clearLayers();
        mallsData.features.forEach(mall => {
            const coords = mall.geometry.coordinates;

            const circle = L.circle([coords[1], coords[0]], {
                radius: currentRadius,
                color: '#ff4d4d',
                weight: 1,
                fillColor: '#ff4d4d',
                fillOpacity: 0.35
            });
            bufferLayerGroup.addLayer(circle);
        });

        // 2. Compute ATMs residing in any Mall Buffer Zone
        coveredAtmIndices = new Set();
        const totalAtms = atmsData.features.length;
        const totalMalls = mallsData.features.length;

        atmsData.features.forEach((atm, index) => {
            const atmCoords = atm.geometry.coordinates;

            for (let mall of mallsData.features) {
                const mallCoords = mall.geometry.coordinates;
                const distance = haversineDistance(atmCoords, mallCoords);

                if (distance <= currentRadius) {
                    coveredAtmIndices.add(index);
                    break;
                }
            }
        });

        const coveredAtmsCount = coveredAtmIndices.size;
        const uncoveredAtmsCount = totalAtms - coveredAtmsCount;

        // 3. Update dashboard values
        const percentCovered = totalAtms > 0 ? ((coveredAtmsCount / totalAtms) * 100) : 0;

        statTotalAtm.innerText = totalAtms;
        statTotalMall.innerText = totalMalls;
        statAtmCovered.innerText = `${coveredAtmsCount} Unit`;
        statAtmUncovered.innerText = `${uncoveredAtmsCount} Unit`;
        labelAtmCovered.innerText = `ATM Dalam Buffer (≤${currentRadius}m)`;

        coveragePercentage.innerText = `${percentCovered.toFixed(1)} %`;
        coverageProgressBar.style.width = `${percentCovered}%`;

        // Adjust color dynamically based on percentage cover
        if (percentCovered > 60) {
            coverageProgressBar.style.background = "linear-gradient(90deg, #16a34a, #22c55e)";
        } else if (percentCovered > 30) {
            coverageProgressBar.style.background = "linear-gradient(90deg, #f7971e, #ffd200)";
        } else {
            coverageProgressBar.style.background = "linear-gradient(90deg, #ff416c, #ff4b2b)";
        }

        // 4. Re-render ATM markers with updated green/red classification
        renderAtms();

        // 5. Update Donut Chart
        updateDonutChart(coveredAtmsCount, uncoveredAtmsCount);
    }

    // 9. DONUT CHART RENDER (CHART.JS INTEGRATION)
    function updateDonutChart(reached, notReached) {
        const ctx = document.getElementById('donut-chart');
        if (!ctx) return;

        if (donutChartInstance) {
            donutChartInstance.data.datasets[0].data = [reached, notReached];
            donutChartInstance.update();
        } else {
            donutChartInstance = new Chart(ctx, {
                type: 'doughnut',
                data: {
                    labels: ['ATM Dalam Buffer', 'ATM Di Luar Buffer'],
                    datasets: [{
                        data: [reached, notReached],
                        backgroundColor: [
                            'rgba(34, 197, 94, 0.85)',  // Green
                            'rgba(255, 77, 77, 0.85)'   // Red
                        ],
                        borderColor: 'rgba(255, 255, 255, 0.08)',
                        borderWidth: 1.5,
                        hoverOffset: 6
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    cutout: '70%',
                    plugins: {
                        legend: {
                            display: true,
                            position: 'bottom',
                            labels: {
                                color: '#94a3b8',
                                font: {
                                    size: 11,
                                    family: "'Inter', sans-serif"
                                },
                                boxWidth: 12,
                                padding: 12
                            }
                        },
                        tooltip: {
                            backgroundColor: 'rgba(10, 15, 30, 0.95)',
                            titleColor: '#f8fafc',
                            bodyColor: '#e2e8f0',
                            borderColor: 'rgba(255, 255, 255, 0.08)',
                            borderWidth: 1,
                            cornerRadius: 6,
                            padding: 8,
                            callbacks: {
                                label: function(context) {
                                    const val = context.raw || 0;
                                    const total = reached + notReached;
                                    const pct = total > 0 ? ((val / total) * 100).toFixed(1) : 0;
                                    return ` ${context.label}: ${val} Unit (${pct}%)`;
                                }
                            }
                        }
                    }
                }
            });
        }
    }

    // 10. INTERACTIVE SLIDER TRIGGER
    bufferSlider.addEventListener('input', (e) => {
        currentRadius = parseInt(e.target.value);
        radiusValDisplay.innerText = `${currentRadius} m`;
        updateAnalysis();
    });

    // 11. DYNAMIC SEARCH COMPONENT (AUTOCOMPLETE ENGINE)
    searchInput.addEventListener('input', (e) => {
        const query = e.target.value.toLowerCase().trim();
        searchResults.innerHTML = '';

        if (!query) {
            searchResults.style.display = 'none';
            clearSearchBtn.style.display = 'none';
            return;
        }

        clearSearchBtn.style.display = 'flex';
        const matches = [];

        // Match Malls
        Object.keys(markerRegistry.malls).forEach(id => {
            const item = markerRegistry.malls[id];
            if (item.name.toLowerCase().includes(query)) {
                matches.push({ id, ...item });
            }
        });

        // Match ATMs
        Object.keys(markerRegistry.atms).forEach(id => {
            const item = markerRegistry.atms[id];
            if (item.name.toLowerCase().includes(query)) {
                matches.push({ id, ...item });
            }
        });

        // Limit results to top 8 entries
        const limitedMatches = matches.slice(0, 8);

        if (limitedMatches.length === 0) {
            searchResults.innerHTML = `
                <div class="search-item" style="color: var(--text-muted); cursor: default;">
                    <span>Hasil tidak ditemukan</span>
                </div>
            `;
            searchResults.style.display = 'block';
            return;
        }

        limitedMatches.forEach(match => {
            const itemElement = document.createElement('div');
            itemElement.className = 'search-item';

            const iconType = match.type === 'atm' ? 'credit-card' : 'shopping-bag';
            const iconClass = match.type === 'atm' ? 'atm' : 'mall';
            const typeLabel = match.type === 'atm' ? 'Unit ATM' : 'Pusat Belanja';

            itemElement.innerHTML = `
                <i data-lucide="${iconType}" class="search-item-icon ${iconClass}"></i>
                <div class="search-item-info">
                    <span class="search-item-name">${match.name}</span>
                    <span class="search-item-meta">${typeLabel} [${match.coords[0].toFixed(4)}, ${match.coords[1].toFixed(4)}]</span>
                </div>
            `;

            // Click listener: Trigger flyTo and marker popup
            itemElement.addEventListener('click', () => {
                searchResults.style.display = 'none';
                searchInput.value = match.name;

                if (match.type === 'mall') {
                    // Trigger custom Mall click event for enlarging
                    match.marker.fire('click');
                } else {
                    // Regular ATM zoom
                    map.flyTo(match.coords, 17, {
                        animate: true,
                        duration: 1.5
                    });
                    setTimeout(() => {
                        match.marker.openPopup();
                        lucide.createIcons();
                    }, 1500);
                }
            });

            searchResults.appendChild(itemElement);
        });

        lucide.createIcons();
        searchResults.style.display = 'block';
    });

    // Hide suggestions dropdown on click outside
    document.addEventListener('click', (e) => {
        if (!searchResults.contains(e.target) && e.target !== searchInput) {
            searchResults.style.display = 'none';
        }
    });

    // Clear Search Input
    clearSearchBtn.addEventListener('click', () => {
        searchInput.value = '';
        searchResults.style.display = 'none';
        clearSearchBtn.style.display = 'none';
        searchInput.focus();
    });

    // 12. QUICK ACTION HUD BUTTONS
    homeBtn.addEventListener('click', () => {
        if (boundaryLayer) {
            if (activeMallMarker) {
                activeMallMarker.setIcon(createMallIcon(false));
                activeMallMarker = null;
            }
            map.closePopup();
            map.fitBounds(boundaryLayer.getBounds(), {
                animate: true,
                duration: 1
            });
        }
    });

    fullscreenBtn.addEventListener('click', () => {
        const dashboard = document.querySelector('.dashboard-container');

        if (!document.fullscreenElement) {
            dashboard.requestFullscreen().then(() => {
                fullscreenBtn.innerHTML = `<i data-lucide="minimize"></i>`;
                lucide.createIcons();
            }).catch(err => {
                console.error(`Fullscreen request failed: ${err.message}`);
            });
        } else {
            document.exitFullscreen().then(() => {
                fullscreenBtn.innerHTML = `<i data-lucide="maximize"></i>`;
                lucide.createIcons();
            });
        }
    });

    // 13. INITIAL RUNS
    initMap();
    loadGeoData();
});
