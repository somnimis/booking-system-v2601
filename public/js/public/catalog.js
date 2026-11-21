/**
 * BookingCatalog Module - Simplified Version
 */

console.log("Catalog.js loaded successfully");
window.addEventListener("error", function (e) {
    console.error(
        "Global error caught:",
        e.message,
        "at",
        e.filename,
        "line",
        e.lineno,
    );
    return false;
});

class BookingCatalog {
    constructor(config = {}) {
        this.config = {
            containerId: config.containerId || "catalogItemsContainer",
            loadingIndicatorId: config.loadingIndicatorId || "loadingIndicator",
            categoryFilterId: config.categoryFilterId || "categoryFilterList",
            paginationId: config.paginationId || "pagination",
            requisitionBadgeId: config.requisitionBadgeId || "requisitionBadge",
            heroTitleId: config.heroTitleId || "catalogHeroTitle",
            searchInputId: config.searchInputId || "catalogSearchInput",
            searchFormId: config.searchFormId || "catalogSearchForm",
            itemsPerPage: config.itemsPerPage || 6,
            defaultCatalogType: config.defaultCatalogType || "venues",
            defaultLayout: config.defaultLayout || "grid",
            apiEndpoints: config.apiEndpoints || {
                venues: {
                    items: "/api/facilities",
                    categories: "/api/facility-categories/venues",
                },
                rooms: {
                    items: "/api/facilities",
                    categories: "/api/facility-categories/rooms",
                },
                equipment: {
                    items: "/api/equipment",
                    categories: "/api/equipment-categories",
                },
            },
            onItemAdded: config.onItemAdded || null,
            onItemRemoved: config.onItemRemoved || null,
            onError: config.onError || null,
        };

        // State
        this.catalogType = this.config.defaultCatalogType;
        this.currentPage = 1;
        this.allItems = [];
        this.itemCategories = [];
        this.currentLayout = this.config.defaultLayout;
        this.selectedItems = [];
        this.cartBadgeCount = 0;
        this.searchQuery = "";
        this.searchTimeout = null;
        this.paginationMeta = {};
        this.elements = {};
        this.CalendarModule = null;
    }

    async init(CalendarModuleClass) {
        this.CalendarModule = CalendarModuleClass;
        this.cacheDomElements();
        this.setupEventListeners();
        this.setInitialUI();

        // Check URL parameter for tab
        const urlParams = new URLSearchParams(window.location.search);
        const tabParam = urlParams.get("tab");
        if (tabParam && ["venues", "rooms", "equipment"].includes(tabParam)) {
            this.catalogType = tabParam;
            document
                .querySelectorAll(".catalog-type-tab[data-type]")
                .forEach((t) => t.classList.remove("active"));
            const tabBtn = document.querySelector(
                `.catalog-type-tab[data-type="${tabParam}"]`,
            );
            if (tabBtn) tabBtn.classList.add("active");
        }

        // Apply tab-scoped visibility (category hidden on rooms, building shown).
        this.applyTabVisibility();

        // Set initial search placeholder
        if (this.elements.searchInput) {
            this.elements.searchInput.placeholder = this.catalogType === "equipment" 
                ? "Search equipment..." 
                : "Search facilities...";
        }

        await this.loadCategories();
        await this.loadCatalogData();
        console.log("BookingCatalog initialized");
    }

    cacheDomElements() {
        this.elements = {
            loadingIndicator: document.getElementById(
                this.config.loadingIndicatorId,
            ),
            catalogItemsContainer: document.getElementById(
                this.config.containerId,
            ),
            categoryFilterList: document.getElementById(
                this.config.categoryFilterId,
            ),
            pagination: document.getElementById(this.config.paginationId),
            requisitionBadge: document.getElementById(
                this.config.requisitionBadgeId,
            ),
            catalogHeroTitle: document.getElementById(this.config.heroTitleId),
            searchInput: document.getElementById(this.config.searchInputId),
            searchForm: document.getElementById(this.config.searchFormId),
            roomsBreadcrumbRow: document.getElementById("roomsBreadcrumbRow"),
            roomsBackBtn: document.getElementById("roomsBackBtn"),
            roomsBreadcrumb: document.getElementById("roomsBreadcrumb"),
            globalSearchOverlay: document.getElementById("globalSearchOverlay"),
            globalSearchResults: document.getElementById("globalSearchResults"),
            closeSearchOverlayBtn: document.getElementById("closeSearchOverlayBtn"),
        };

        // Rooms drill-down state: null = container preview, else container ID.
        this.activeContainerId = null;
        this.activeContainerName = null;
    }

    setInitialUI() {
        document.querySelectorAll(".catalog-type-tab[data-type]").forEach((tab) => {
            if (tab.dataset.type === this.catalogType)
                tab.classList.add("active");
        });

                // Set initial active state on layout toggle.
        document.querySelectorAll(".layout-option-btn").forEach((btn) => {
            btn.classList.toggle("active", btn.dataset.layout === this.currentLayout);
        });
    }

    setupEventListeners() {
        // Tab switching (exclude layout toggle buttons — they share .catalog-type-tab styling)
        document.querySelectorAll(".catalog-type-tab[data-type]").forEach((tab) => {
            tab.addEventListener("click", (e) => {
                e.preventDefault();
                this.switchCatalogType(tab.dataset.type);
            });
        });

        // Search
        if (this.elements.searchForm) {
            this.elements.searchForm.addEventListener("submit", (e) =>
                e.preventDefault(),
            );
        }
        if (this.elements.searchInput) {
            this.elements.searchInput.addEventListener("input", () => {
                clearTimeout(this.searchTimeout);
                this.searchTimeout = setTimeout(
                    () => this.performSearch(),
                    300,
                );
            });
            this.elements.searchInput.addEventListener("keydown", (e) => {
                if (e.key === "Escape") this.clearSearch();
            });
        }

        // Add/Remove buttons (delegation)
        this.elements.catalogItemsContainer.addEventListener(
            "click",
            async (e) => {
                const button = e.target.closest(".add-remove-btn");
                if (button && !button.disabled)
                    await this.handleAddRemoveAction(button);
            },
        );

        // Quantity input validation for equipment
        this.elements.catalogItemsContainer.addEventListener("input", (e) => {
            if (e.target.classList.contains("quantity-input")) {
                this.validateQuantityInput(e.target);
            }
        });

        // Check availability
        this.elements.catalogItemsContainer.addEventListener('click', async (e) => {
            const button = e.target.closest('.check-availability-btn');
            if (button) {
                e.preventDefault();
                await this.openAvailabilityStrip(button);
            }
        });


        // Storage events for cross-page sync
        window.addEventListener("storage", (e) => {
            if (e.key === "formUpdated") {
                this.fetchSelectedItems();
            }
        });

                // Inline layout toggle (Grid / List)
        document.querySelectorAll(".layout-option-btn").forEach((btn) => {
            btn.addEventListener("click", () => {
                this.currentLayout = btn.dataset.layout;
                document.querySelectorAll(".layout-option-btn").forEach((b) => {
                    b.classList.toggle("active", b === btn);
                });
                this.filterAndRenderItems();
            });
        });

        // Rooms drill-down: back button
        if (this.elements.roomsBackBtn) {
            this.elements.roomsBackBtn.addEventListener("click", () => {
                this.resetToBuildingPreview();
            });
        }

        // Search overlay: close/clear
        if (this.elements.closeSearchOverlayBtn) {
            this.elements.closeSearchOverlayBtn.addEventListener("click", () => {
                this.clearSearch();
                this.hideSearchOverlay();
            });
        }
    }

    /**
     * Single source of truth for tab-scoped sidebar visibility.
     * Called from init() (page refresh) and switchCatalogType() (user click).
     */
    applyTabVisibility() {
        const buildingCard = document.getElementById("buildingFilterCard");
        if (buildingCard)
            buildingCard.style.display = this.catalogType === "rooms" ? "block" : "none";

        const categoryCard = this.elements.categoryFilterList?.closest(".sidebar-card");
        if (categoryCard)
            categoryCard.style.display = this.catalogType === "rooms" ? "none" : "block";
    }

    async switchCatalogType(type) {
        // Update URL
        const url = new URL(window.location);
        url.searchParams.set("tab", type);
        window.history.pushState({}, "", url);
        this.catalogType = type;
        this.currentPage = 1;
        this.searchQuery = "";
        if (this.elements.searchInput) this.elements.searchInput.value = "";

        const titles = {
            venues: "Venues & Event Spaces",
            rooms: "Rooms & Dormitories",
            equipment: "Equipment Catalog",
        };
        if (this.elements.catalogHeroTitle)
            this.elements.catalogHeroTitle.textContent = titles[type];

        // Update search input placeholder to match context
        if (this.elements.searchInput) {
            this.elements.searchInput.placeholder = type === "equipment" 
                ? "Search equipment..." 
                : "Search facilities...";
        }

        document.querySelectorAll(".catalog-type-tab[data-type]").forEach((tab) => {
            tab.classList.toggle("active", tab.dataset.type === type);
        });

        // Tab-scoped sidebar visibility (single source of truth).
        this.applyTabVisibility();

        // Reset drill-down state on any tab switch
        this.activeContainerId = null;
        this.activeContainerName = null;
        this.hideSearchOverlay();
        const allRadio = document.getElementById("buildingAll");
        if (allRadio) allRadio.checked = true;

        // Reload categories for the new tab
        await this.loadCategories();
        await this.loadCatalogData();
    }

    async loadCategories() {
        const api = this.config.apiEndpoints[this.catalogType];
        const response = await this.fetchData(api.categories);
        this.itemCategories = Array.isArray(response)
            ? response
            : response.data || [];
        this.renderCategoryFilters();

        // Load buildings for rooms tab
        if (this.catalogType === "rooms") {
            await this.loadBuildings();
        }
    }

    async loadBuildings() {
        const buildingFilterList =
            document.getElementById("buildingFilterList");
        if (!buildingFilterList) return;

        // Container buildings — role-scoped via the existing dropdown endpoint.
        const response = await this.fetchData(
            "/api/facilities/dropdown?role=container&per_page=100",
        );
        const buildings = response.data || [];

        const allRow = `
            <div class="form-check mb-1">
                <input class="form-check-input building-filter" type="radio"
                       name="buildingFilter" id="buildingAll" value="" checked>
                <label class="form-check-label small" for="buildingAll">All Buildings</label>
            </div>`;

        const rows = buildings.map((b) => `
            <div class="form-check mb-1">
                <input class="form-check-input building-filter" type="radio"
                       name="buildingFilter" id="building${b.facility_id}"
                       value="${b.facility_id}" data-name="${this.escapeHtml(b.facility_name)}">
                <label class="form-check-label small" for="building${b.facility_id}">
                    ${b.facility_name}
                    ${b.facility_code ? `<span class="text-muted">(${b.facility_code})</span>` : ""}
                </label>
            </div>`).join("");

        buildingFilterList.innerHTML = buildings.length === 0
            ? '<div class="text-muted small">No buildings available</div>'
            : allRow + rows;

        // Single-select: choosing a building jumps straight to its rooms.
        document.querySelectorAll(".building-filter").forEach((radio) => {
            radio.addEventListener("change", () => {
                if (!radio.checked) return;
                const id = radio.value;
                if (!id) {
                    // "All Buildings" → back to preview
                    this.resetToBuildingPreview();
                    return;
                }
                this.activeContainerId = id;
                this.activeContainerName = radio.dataset.name || "";
                this.currentPage = 1;
                this.loadCatalogData();
            });
        });
    }

    renderCategoryFilters() {
        if (!this.elements.categoryFilterList) return;

        const container = this.elements.categoryFilterList;
        container.innerHTML = `
            <div class="category-item">
                <div class="form-check">
                    <input class="form-check-input category-filter" type="radio"
                           name="categoryFilter" id="allCategories" value="" checked>
                    <label class="form-check-label" for="allCategories">All Categories</label>
                </div>
            </div>
        `;

        const categories = this.itemCategories;

        categories.forEach((category) => {
            const hasSubcats = category.subcategories?.length > 0;
            const categoryHtml = `
                <div class="category-item" data-category-id="${category.category_id}">
                    <div class="form-check d-flex justify-content-between align-items-center">
                        <div>
                            <input class="form-check-input category-filter" type="radio"
                                   name="categoryFilter" id="category${category.category_id}" value="${category.category_id}">
                            <label class="form-check-label" for="category${category.category_id}">${category.category_name}</label>
                        </div>
                        ${hasSubcats ? '<i class="bi bi-chevron-up toggle-arrow" style="cursor:pointer"></i>' : ""}
                    </div>
${
    hasSubcats
        ? `
    <div class="subcategory-list ms-3" style="overflow: hidden; max-height: ${category.subcategories.length * 35}px;">
        ${category.subcategories
            .map(
                (sub) => `
            <div class="form-check">
                <input class="form-check-input subcategory-filter" type="radio"
                       name="subcategoryFilter" id="subcategory${sub.subcategory_id}" value="${sub.subcategory_id}"
                       data-category="${category.category_id}">
                <label class="form-check-label small" for="subcategory${sub.subcategory_id}">
                    ${sub.subcategory_name}
                </label>
            </div>
        `,
            )
            .join("")}
    </div>
`
        : ""
}
                </div>
            `;
            container.insertAdjacentHTML("beforeend", categoryHtml);

            const toggleArrow = container.querySelector(
                `[data-category-id="${category.category_id}"] .toggle-arrow`,
            );
            if (toggleArrow) {
                const subcatList = container.querySelector(
                    `[data-category-id="${category.category_id}"] .subcategory-list`,
                );
                toggleArrow.addEventListener("click", () => {
                    const isExpanded = subcatList.style.maxHeight !== "0px";
                    subcatList.style.maxHeight = isExpanded
                        ? "0"
                        : `${subcatList.scrollHeight}px`;
                    toggleArrow.classList.replace(
                        isExpanded ? "bi-chevron-up" : "bi-chevron-down",
                        isExpanded ? "bi-chevron-down" : "bi-chevron-up",
                    );
                });
            }
        });

        this.setupCategoryEvents();
    }

    setupCategoryEvents() {
        // Radios handle mutual exclusion natively — just reset conflicting
        // subcategory selection when a category changes, then reload.
        document.querySelectorAll(".category-filter").forEach((radio) => {
            radio.addEventListener("change", () => {
                if (!radio.checked) return;
                // Clear all subcategory selections when switching category.
                document.querySelectorAll(".subcategory-filter").forEach(
                    (sub) => (sub.checked = false),
                );
                this.filterAndRenderItems();
            });
        });

        document.querySelectorAll(".subcategory-filter").forEach((radio) => {
            radio.addEventListener("change", () => {
                if (!radio.checked) return;
                // Clear parent category + all-categories to avoid mixed intent.
                document
                    .querySelectorAll(".category-filter")
                    .forEach((cat) => (cat.checked = false));
                this.filterAndRenderItems();
            });
        });
    }

    getSelectedFilters() {
        const category = document.querySelector(".category-filter:checked")?.value || "";
        const subcategory = document.querySelector(".subcategory-filter:checked")?.value || "";
        const building = document.querySelector(".building-filter:checked")?.value || "";
        return { category, subcategory, building };
    }

    async loadCatalogData() {
        try {
            // Show loading indicator
            if (this.elements.loadingIndicator) {
                this.elements.loadingIndicator.style.display = "block";
            }
            if (this.elements.catalogItemsContainer) {
                this.elements.catalogItemsContainer.classList.add("d-none");
            }

            const api = this.config.apiEndpoints[this.catalogType];
            if (!api) {
                console.error("Unknown catalog type:", this.catalogType);
                return;
            }
            const { category, subcategory, building } = this.getSelectedFilters();

            const params = new URLSearchParams({
                page: this.currentPage,
                per_page: this.config.itemsPerPage,
            });

            // Role + drill-down resolution for Rooms tab.
            if (this.catalogType === "venues") params.append("role", "Venue");
            if (this.catalogType === "rooms") {
                if (this.activeContainerId) {
                    params.append("role", "Room");
                    params.append("parent_facility_id", this.activeContainerId);
                } else {
                    params.append("role", "Container");
                }
            }

            if (this.searchQuery) params.append("search", this.searchQuery);
            if (category) params.append("category", category);
            if (subcategory) params.append("subcategory", subcategory);
            if (building) params.append("building", building);

            const response = await this.fetchData(
                `${api.items}?${params.toString()}`,
            );

            // Handle paginated response (equipment) and non-paginated (venues/rooms)
            if (response && response.data) {
                this.allItems = Array.isArray(response.data)
                    ? response.data
                    : [];
                this.paginationMeta = {
                    current_page: response.current_page || 1,
                    last_page: response.last_page || 1,
                    total: response.total || this.allItems.length,
                    per_page: response.per_page || this.config.itemsPerPage,
                };
            } else if (Array.isArray(response)) {
                this.allItems = response;
                this.paginationMeta = {
                    current_page: 1,
                    last_page: 1,
                    total: response.length,
                    per_page: response.length,
                };
            } else {
                this.allItems = [];
                this.paginationMeta = {
                    current_page: 1,
                    last_page: 1,
                    total: 0,
                    per_page: this.config.itemsPerPage,
                };
            }

            this.renderItems();
            this.renderPagination();
            await this.fetchSelectedItems();

            // Hide loading indicator
            if (this.elements.catalogItemsContainer) {
                this.elements.catalogItemsContainer.classList.remove("d-none");
            }
            if (this.elements.loadingIndicator) {
                this.elements.loadingIndicator.style.display = "none";
            }
        } catch (error) {
            console.error("Error loading data:", error);
            if (this.elements.loadingIndicator) {
                this.elements.loadingIndicator.style.display = "none";
            }
            if (this.config.onError) this.config.onError(error);
        }
    }

    filterAndRenderItems() {
        this.currentPage = 1;
        this.loadCatalogData();
    }

    renderItems() {
        const container = this.elements.catalogItemsContainer;
        container.innerHTML = "";
        container.classList.remove("grid-layout", "list-layout");
        container.classList.add(`${this.currentLayout}-layout`);

        this.renderRoomsBreadcrumb();

        if (!this.allItems.length) {
            let icon = "bi-building";
            if (this.catalogType === "rooms") icon = "bi-door-open";
            else if (this.catalogType === "equipment") icon = "bi-box-seam";

            container.innerHTML = `<div style="grid-column:1/-1; display:flex; flex-direction:column; justify-content:center; align-items:center; min-height:220px;">
                <i class="bi ${icon} fs-1 text-muted"></i>
                <h4 class="mt-2">No ${this.catalogType} found</h4>
                <p class="text-muted">Try adjusting your filters or search criteria</p>
            </div>`;
            return;
        }

        const renderMethod =
            this.currentLayout === "grid"
                ? this.renderGridCard
                : this.renderListCard;
        container.innerHTML = this.allItems
            .map((item) => renderMethod.call(this, item))
            .join("");

        // Add click handlers for item titles
        document
            .querySelectorAll(".catalog-card-details h5")
            .forEach((title) => {
                title.addEventListener("click", () => {
                    const id = title.getAttribute("data-id");
                    this.showItemDetails(id);
                });
            });

        // Container preview cards (grid only): whole card + View Rooms btn
        // share the drill-down behavior. Button click already bubbles up,
        // so a single card-level listener covers both — no guard needed.
        if (this.catalogType === "rooms" && !this.activeContainerId) {
            document.querySelectorAll(".catalog-card").forEach((card) => {
                const btn = card.querySelector(".view-rooms-btn");
                if (!btn) return; // only container cards carry this button
                card.style.cursor = "pointer";
                card.addEventListener("click", () => {
                    this.activeContainerId = btn.dataset.id;
                    this.activeContainerName = btn.dataset.name || "";
                    this.currentPage = 1;
                    this.loadCatalogData();
                });
            });
        }
    }

        /**
     * Show/hide breadcrumb + back button for the Rooms drill-down.
     * Visible only on Rooms tab AND when inside a container.
     */
    /**
     * Exit drill-down → back to container preview.
     * Also clears the building radio so it can't filter the preview by
     * a parent_facility_id that no Container matches.
     */
    resetToBuildingPreview() {
        this.activeContainerId = null;
        this.activeContainerName = null;
        this.currentPage = 1;

        // Reset building filter back to "All Buildings".
        const allRadio = document.getElementById("buildingAll");
        if (allRadio) allRadio.checked = true;

        this.loadCatalogData();
    }

    renderRoomsBreadcrumb() {
        const row = this.elements.roomsBreadcrumbRow;
        const crumb = this.elements.roomsBreadcrumb;
        if (!row || !crumb) return;

        const insideContainer = this.catalogType === "rooms" && this.activeContainerId;

        if (!insideContainer) {
            row.classList.add("d-none");
            row.classList.remove("d-flex");
            return;
        }

        row.classList.remove("d-none");
        row.classList.add("d-flex", "flex-nowrap");
        crumb.innerHTML = `
            <li class="breadcrumb-item"><a href="#" data-crumb="root">All Buildings</a></li>
            <li class="breadcrumb-item active" aria-current="page">${this.escapeHtml(this.activeContainerName || "")}</li>`;

        // Clicking "All Buildings" returns to preview.
        crumb.querySelector('[data-crumb="root"]').addEventListener("click", (e) => {
            e.preventDefault();
            this.resetToBuildingPreview();
        });
    }

    renderGridCard(item) {
        const isEquipment = this.catalogType === "equipment";
        const name = isEquipment ? item.equipment_name : item.facility_name;
        const id = isEquipment ? item.equipment_id : item.facility_id;
        const image = this.getPrimaryImage(item);
        const buildingInfo =
            this.catalogType === "rooms" && item.parent_facility
                ? `<span><i class="bi bi-building"></i> ${item.parent_facility.facility_name}</span>`
                : "";

        return `
            <div class="catalog-card">
                <span class="item-type-badge badge ${isEquipment ? "bg-info" : "bg-warning"}">${isEquipment ? "Equipment" : this.catalogType === "rooms" ? "Room" : "Venue"}</span>
                <div class="catalog-card-img-wrap">
                    <img src="${image}" class="catalog-card-img" onerror="this.src='https://res.cloudinary.com/dn98ntlkd/image/upload/v1759850278/t4fyv56wog6pglhwvwtn.png'">
                    <div class="card-hover-overlay">
                        <div class="catalog-card-actions">
                            ${
                                item.facility_role === "Container"
                                    ? `<button type="button" class="btn btn-link text-white view-rooms-btn form-action-btn" data-id="${id}" data-name="${this.escapeHtml(name)}" style="font-size:1.05rem;text-decoration:none;">View Rooms</button>`
                                    : `${isEquipment ? this.getEquipmentActions(item) : this.getFacilityActions(item)}
                                       ${this.getCheckAvailabilityBtn(item, id, name, image)}`
                            }
                        </div>
                    </div>
                </div>
                <div class="catalog-card-details">
                <h5 data-id="${id}" title="${name}">${name}</h5>
                    <div class="catalog-card-meta">
                        ${
                            isEquipment
                                ? `<span><i class="bi bi-tags-fill"></i> ${item.category.category_name}</span>
                             <span><i class="bi bi-box-seam"></i> ${item.available_quantity}/${item.total_quantity} available</span>`
                                : (this.catalogType === "rooms" && item.facility_role === "Container"
                                    ? `<span><i class="bi bi-door-open-fill"></i> ${item.child_facilities_count ?? 0} rooms</span>
                                       <span><i class="bi bi-tags-fill"></i> ${item.category?.category_name || "Uncategorized"}</span>`
                                    : `<span><i class="bi bi-people-fill"></i> ${item.capacity || "N/A"}</span>
                                       <span><i class="bi bi-tags-fill"></i> ${item.subcategory?.subcategory_name || item.category?.category_name || ""}</span>
                                       ${buildingInfo}`)
                        }
                    </div>
<p class="facility-description" title="${item.description || ""}">${this.truncateText(item.description || "No description available", 65)}</p>
                    ${item.facility_role === "Container"
                        ? ""
                        : `<div class="catalog-card-fee"><i class="bi bi-cash-stack"></i> ₱${parseFloat(item.base_fee || 0).toLocaleString()} (${item.rate_type})</div>`}
                </div>
            </div>
        `;
    }

    renderListCard(item) {
        const isEquipment = this.catalogType === "equipment";
        const name = isEquipment ? item.equipment_name : item.facility_name;
        const id = isEquipment ? item.equipment_id : item.facility_id;
        const image = this.getPrimaryImage(item);
        const buildingInfo =
            this.catalogType === "rooms" && item.parent_facility
                ? `<span><i class="bi bi-building"></i> ${item.parent_facility.facility_name}</span>`
                : "";

return `
    <div class="catalog-card">
        <div class="catalog-card-img-wrapper">
            <img src="${image}" class="catalog-card-img"
                onerror="this.src='https://res.cloudinary.com/dn98ntlkd/image/upload/v1759850278/t4fyv56wog6pglhwvwtn.png'">
        </div>

        <div class="catalog-card-details">
            <div class="d-flex justify-content-between align-items-center mb-2">
                <h5 data-id="${id}" title="${name}">${name}</h5>
            </div>
            <div class="catalog-card-meta">
                ${
                    isEquipment
                        ? `<span><i class="bi bi-tags-fill"></i> ${item.category.category_name}</span>
                           <span><i class="bi bi-box-seam"></i> ${item.available_quantity}/${item.total_quantity} available</span>`
                        : `<span><i class="bi bi-people-fill"></i> ${item.capacity || "N/A"}</span>
                           <span><i class="bi bi-tags-fill"></i> ${item.subcategory?.subcategory_name || item.category.category_name}</span>
                           ${buildingInfo}`
                }
            </div>
            <p class="facility-description" title="${item.description || ""}">${this.truncateText(item.description || "No description available", 150)}</p>
        </div>

        <div class="catalog-card-actions">
            ${item.facility_role === "Container"
                ? `<button type="button" class="btn btn-primary view-rooms-btn form-action-btn mb-2" data-id="${id}" data-name="${this.escapeHtml(name)}"><i class="bi bi-door-open me-1"></i> View Rooms</button>`
                : `<div class="catalog-card-fee mb-2 text-center"><i class="bi bi-cash-stack"></i> ₱${parseFloat(item.base_fee || 0).toLocaleString()} (${item.rate_type})</div>
                   ${isEquipment ? this.getEquipmentActions(item) : this.getFacilityActions(item)}
                   ${this.getCheckAvailabilityBtn(item, id, name, image)}`}
        </div>
    </div>
`;
    }

    getEquipmentActions(item) {
        const isSelected = this.selectedItems.some(
            (s) =>
                s.type === "equipment" &&
                parseInt(s.equipment_id) === item.equipment_id,
        );
        const selectedItem = this.selectedItems.find(
            (s) =>
                s.type === "equipment" &&
                parseInt(s.equipment_id) === item.equipment_id,
        );
        const currentQty = selectedItem?.quantity || 1;
        const maxQty = item.available_quantity || 0;
        const isUnavailable = item.status.status_id !== 1 || maxQty === 0;

        if (isUnavailable) {
            return `<div class="equipment-actions"><div class="equipment-quantity-selector"><input type="number" class="form-control quantity-input" value="${currentQty}" min="1" max="${maxQty}" disabled><button class="btn btn-secondary add-remove-btn form-action-btn" disabled>Unavailable</button></div></div>`;
        }

        if (isSelected) {
            return `<div class="equipment-actions"><div class="equipment-quantity-selector"><input type="number" class="form-control quantity-input" value="${currentQty}" min="1" max="${maxQty}"><button class="btn btn-danger add-remove-btn form-action-btn" data-id="${item.equipment_id}" data-type="equipment" data-action="remove">Remove</button></div></div>`;
        }

        return `<div class="equipment-actions"><div class="equipment-quantity-selector"><input type="number" class="form-control quantity-input" value="1" min="1" max="${maxQty}"><button class="btn btn-primary add-remove-btn form-action-btn" data-id="${item.equipment_id}" data-type="equipment" data-action="add">Add</button></div></div>`;
    }

    getFacilityActions(item) {
        // Container preview cards are navigation-only — no add/remove.
        if (item.facility_role === "Container") return "";
        const isUnavailable = item.status?.status_id === 2;
        const isSelected = this.selectedItems.some(
            (s) =>
                s.type === "facility" &&
                parseInt(s.facility_id) === item.facility_id,
        );

        if (isUnavailable)
            return `<button class="btn btn-secondary add-remove-btn form-action-btn" disabled>Unavailable</button>`;
        if (isSelected)
            return `<button class="btn btn-danger add-remove-btn form-action-btn" data-id="${item.facility_id}" data-type="facility" data-action="remove">Remove from form</button>`;
        return `<button class="btn btn-primary add-remove-btn form-action-btn" data-id="${item.facility_id}" data-type="facility" data-action="add">Add to form</button>`;
    }

    getCheckAvailabilityBtn(item, id, name, image) {
        if (item.facility_role === "Container") return "";
        const isEquipment = this.catalogType === "equipment";
        let additionalData = "";
        if (isEquipment) {
            additionalData = `data-item-available-qty="${item.available_quantity || 0}" data-item-total-qty="${item.total_quantity || 0}"`;
        } else {
            additionalData = `data-item-capacity="${item.capacity || "N/A"}" data-item-fee="${parseFloat(item.base_fee).toLocaleString()}"`;
            if (this.catalogType === "rooms" && item.parent_facility) {
                additionalData += ` data-item-building="${this.escapeHtml(item.parent_facility.facility_name)}"`;
            }
        }

        return `<button class="btn btn-light btn-outline-secondary check-availability-btn form-action-btn" 
                    data-item-id="${id}" 
                    data-item-name="${this.escapeHtml(name)}" 
                    data-item-type="${isEquipment ? "equipment" : "facility"}"
                    data-item-image="${image}" 
                    data-item-category="${this.escapeHtml(item.category.category_name)}"
                    data-item-status="${item.status.status_name}" 
                    data-item-status-color="${item.status.color_code}"
                    ${additionalData}>
                    <i class="bi bi-calendar-check me-1"></i> Check Availability
                </button>`;
    }

    renderPagination() {
        const container = this.elements.pagination;
        if (!container) return;

        const { current_page, last_page } = this.paginationMeta;
        if (last_page <= 1) {
            container.innerHTML = "";
            return;
        }

        let html = "";
        if (current_page > 1)
            html += `<li class="page-item"><a class="page-link" href="#" data-page="${current_page - 1}">&laquo;</a></li>`;

        for (
            let i = Math.max(1, current_page - 2);
            i <= Math.min(last_page, current_page + 2);
            i++
        ) {
            html += `<li class="page-item ${i === current_page ? "active" : ""}"><a class="page-link" href="#" data-page="${i}">${i}</a></li>`;
        }

        if (current_page < last_page)
            html += `<li class="page-item"><a class="page-link" href="#" data-page="${current_page + 1}">&raquo;</a></li>`;

        container.innerHTML = html;
        container.querySelectorAll(".page-link").forEach((link) => {
            link.addEventListener("click", (e) => {
                e.preventDefault();
                this.currentPage = parseInt(link.dataset.page);
                this.loadCatalogData();
                window.scrollTo({
                    top: this.elements.catalogItemsContainer?.offsetTop - 100,
                    behavior: "smooth",
                });
            });
        });
    }

    async fetchSelectedItems() {
        try {
            const response = await this.fetchData("/api/requisition/get-items");
            this.selectedItems = response.data?.selected_items || [];
            
            // Force the count from the backend. If it's missing for some reason, 
            // fallback to the raw length of the filtered JS array.
            this.cartBadgeCount = response.data?.cart_count !== undefined 
                ? response.data.cart_count 
                : this.selectedItems.filter(s => s.type !== 'service').length;
                
            this.updateCartBadge();
            this.syncButtonsWithSelectedItems();
        } catch (e) {
            console.warn("Failed to fetch selected items:", e);
            this.selectedItems = [];
            this.cartBadgeCount = 0;
            this.updateCartBadge();
        }
    }


    syncButtonsWithSelectedItems() {
        // Reset all add-remove buttons to default state first
        document.querySelectorAll(".add-remove-btn").forEach((btn) => {
            const type = btn.dataset.type;
            if (type === "equipment") {
                btn.textContent = "Add";
                btn.classList.remove("btn-danger");
                btn.classList.add("btn-primary");
                btn.dataset.action = "add";
            } else {
                btn.textContent = "Add to form";
                btn.classList.remove("btn-danger");
                btn.classList.add("btn-primary");
                btn.dataset.action = "add";
            }
        });

        // Update buttons for selected items
        this.selectedItems.forEach((selectedItem) => {
            const id = selectedItem.equipment_id || selectedItem.facility_id;
            const type = selectedItem.type;

            const button = document.querySelector(
                `.add-remove-btn[data-id="${id}"][data-type="${type}"]`,
            );
            if (!button) return;

            if (type === "equipment") {
                button.textContent = "Remove";
                button.classList.remove("btn-primary");
                button.classList.add("btn-danger");
                button.dataset.action = "remove";

                const card = button.closest(".catalog-card");
                const quantityInput = card?.querySelector(".quantity-input");
                if (quantityInput) {
                    quantityInput.value = selectedItem.quantity || 1;
                }
            } else {
                button.textContent = "Remove from form";
                button.classList.remove("btn-primary");
                button.classList.add("btn-danger");
                button.dataset.action = "remove";
            }
        });

        // Mark grid cards whose item is in the form so the overlay stays visible.
        document.querySelectorAll(".grid-layout .catalog-card").forEach((card) => {
            const inForm = !!card.querySelector(".add-remove-btn[data-action='remove']");
            card.classList.toggle("in-form", inForm);
        });
    }

    updateCartBadge() {
        if (!this.elements.requisitionBadge) return;
        
        // Ensure it's a number
        const count = parseInt(this.cartBadgeCount) || 0;

        if (count > 0) {
            this.elements.requisitionBadge.textContent = count;
            this.elements.requisitionBadge.style.display = "";
            this.elements.requisitionBadge.classList.remove("d-none");
        } else {
            this.elements.requisitionBadge.style.display = "none";
            this.elements.requisitionBadge.classList.add("d-none");
        }
    }

    validateQuantityInput(input) {
        const button = input
            .closest(".equipment-quantity-selector")
            ?.querySelector(".add-remove-btn");
        if (!button) return;

        const id = button.dataset.id;
        const quantity = parseInt(input.value) || 0;

        const equipmentItem = this.allItems.find(
            (item) => item.equipment_id === parseInt(id),
        );

        if (equipmentItem) {
            const availableQty = equipmentItem.available_quantity || 0;

            if (quantity > availableQty) {
                input.classList.add("is-invalid");
                let errorMsg =
                    input.parentNode.querySelector(".quantity-error");
                if (!errorMsg) {
                    errorMsg = document.createElement("div");
                    errorMsg.className =
                        "quantity-error text-danger small mt-1";
                    input.parentNode.appendChild(errorMsg);
                }
                errorMsg.textContent = `Max: ${availableQty}`;
            } else {
                input.classList.remove("is-invalid");
                const errorMsg =
                    input.parentNode.querySelector(".quantity-error");
                if (errorMsg) errorMsg.remove();
            }

            if (quantity < 1) {
                input.classList.add("is-invalid");
            }
        }
    }

    async handleAddRemoveAction(button) {
        const id = button.dataset.id;
        const type = button.dataset.type;
        const action = button.dataset.action;
        let quantity = 1;

        if (type === "equipment") {
            const quantityInput = button
                .closest(".equipment-quantity-selector")
                ?.querySelector(".quantity-input");
            quantity = parseInt(quantityInput?.value) || 1;
        }

        try {
            if (action === "add") {
                await this.addToForm(id, type, quantity);
            } else if (action === "remove") {
                await this.removeFromForm(id, type);
            }
            
            // Wait for the fetch to complete BEFORE broadcasting the update
            await this.fetchSelectedItems(); 
            localStorage.setItem("formUpdated", Date.now().toString());
            
        } catch (error) {
            this.showToast(error.message, "error");
        }
    }

    async addToForm(id, type, quantity) {
        // Find the item name before making the API call
        let itemName = "";
        if (type === "equipment") {
            const equipmentItem = this.allItems.find(
                (item) => item.equipment_id === parseInt(id),
            );
            itemName = equipmentItem?.equipment_name || "Equipment";
        } else {
            const facilityItem = this.allItems.find(
                (item) => item.facility_id === parseInt(id),
            );
            itemName = facilityItem?.facility_name || "Facility";
        }

        const response = await this.fetchData("/api/requisition/add-item", {
            method: "POST",
            body: JSON.stringify({
                type: type,
                equipment_id: type === "equipment" ? parseInt(id) : undefined,
                facility_id: type === "facility" ? parseInt(id) : undefined,
                quantity: quantity,
            }),
        });

        if (!response?.success)
            throw new Error(response?.message || "Failed to add item");

        // Use the actual item name in the toast
        this.showToast(`${itemName} added to form`, "success");
        if (this.config.onItemAdded)
            this.config.onItemAdded(id, type, quantity);
    }

    async removeFromForm(id, type) {
        // Find the item name before making the API call
        let itemName = "";
        if (type === "equipment") {
            const equipmentItem = this.allItems.find(
                (item) => item.equipment_id === parseInt(id),
            );
            itemName = equipmentItem?.equipment_name || "Equipment";
        } else {
            const facilityItem = this.allItems.find(
                (item) => item.facility_id === parseInt(id),
            );
            itemName = facilityItem?.facility_name || "Facility";
        }

        const response = await this.fetchData("/api/requisition/remove-item", {
            method: "POST",
            body: JSON.stringify({
                type: type,
                equipment_id: type === "equipment" ? parseInt(id) : undefined,
                facility_id: type === "facility" ? parseInt(id) : undefined,
            }),
        });

        if (!response?.success)
            throw new Error(response?.message || "Failed to remove item");

        // Use the actual item name in the toast
        this.showToast(`${itemName} removed from form`);
        if (this.config.onItemRemoved) this.config.onItemRemoved(id, type);
    }

    /**
     * Global fuzzy search → rendered in the overlay.
     * Routes to facilities endpoint (Venues/Rooms) or equipment endpoint based on tab.
     */
    async performSearch() {
        const q = this.elements.searchInput?.value.trim() || "";
        this.searchQuery = q;

        if (this.elements.clearSearchBtn)
            this.elements.clearSearchBtn.style.display = q ? "block" : "none";

        if (!q) {
            this.hideSearchOverlay();
            return;
        }

        try {
            const isEquipment = this.catalogType === "equipment";
            const endpoint = isEquipment 
                ? "/api/equipment/global-search" 
                : "/api/facilities/global-search";
                
            const response = await this.fetchData(
                `${endpoint}?q=${encodeURIComponent(q)}`,
            );
            
            const data = response.data || [];
            
            // Tag results with type so renderer can format/route correctly
            const normalized = data.map(item => ({
                ...item,
                _type: isEquipment ? 'equipment' : 'facility'
            }));
            
            this.renderSearchOverlay(normalized);
        } catch (err) {
            console.error("Global search failed:", err);
            this.showToast("Search failed. Try again.", "error");
        }
    }

    renderSearchOverlay(results) {
        const overlay = this.elements.globalSearchOverlay;
        const list = this.elements.globalSearchResults;
        if (!overlay || !list) return;

        overlay.classList.remove("d-none");

        // Hide the tab-scoped list while search results are showing.
        this.elements.catalogItemsContainer?.classList.add("d-none");
        this.elements.pagination?.classList.add("d-none");
        this.elements.roomsBreadcrumbRow?.classList.add("d-none");

        if (!results.length) {
            list.innerHTML = `<div class="list-group-item text-muted">No matches found.</div>`;
            return;
        }

        list.innerHTML = results.map((r) => {
            const thumb = r.thumbnail || "https://res.cloudinary.com/dn98ntlkd/image/upload/v1759850278/t4fyv56wog6pglhwvwtn.png";
            const isEq = r._type === 'equipment';
            
            // Extract fields based on type
            const name = isEq ? r.equipment_name : r.facility_name;
            const id = isEq ? r.equipment_id : r.facility_id;
            
            // Determine routing URL and meta label
            let url = `/facility/${id}`;
            let meta = "";
            
            if (isEq) {
                url = `/equipment-details/${id}`;
                meta = "Equipment";
            } else {
                meta = r.parent_facility_name
                    ? `Room · ${this.escapeHtml(r.parent_facility_name)}`
                    : this.escapeHtml(r.facility_role);
            }

            return `
                <a href="${url}" class="list-group-item list-group-item-action d-flex gap-3 align-items-center search-result-item">
                    <img src="${thumb}" style="width:48px;height:48px;object-fit:cover;border-radius:6px;">
                    <div class="flex-grow-1">
                        <div class="fw-semibold">${this.escapeHtml(name)}</div>
                        <div class="text-muted small">${meta}</div>
                    </div>
                    <i class="bi bi-arrow-right text-muted"></i>
                </a>`;
        }).join("");
    }

    hideSearchOverlay() {
        if (this.elements.globalSearchOverlay)
            this.elements.globalSearchOverlay.classList.add("d-none");
        if (this.elements.globalSearchResults)
            this.elements.globalSearchResults.innerHTML = "";

        // Restore the tab list + pagination + breadcrumb (if applicable).
        this.elements.catalogItemsContainer?.classList.remove("d-none");
        this.elements.pagination?.classList.remove("d-none");
        this.renderRoomsBreadcrumb(); // re-evaluates breadcrumb visibility
    }

    clearSearch() {
        if (this.elements.searchInput) this.elements.searchInput.value = "";
        this.searchQuery = "";
        this.hideSearchOverlay();
    }

    showItemDetails(itemId) {
        const item = this.allItems.find((item) => {
            if (this.catalogType === "equipment")
                return item.equipment_id == itemId;
            return item.facility_id == itemId;
        });

        if (!item) return;

        const isEquipment = this.catalogType === "equipment";

        // Redirect based on item type
        if (isEquipment) {
            window.location.href = `/equipment-details/${itemId}`;
        } else {
            window.location.href = `/facility/${itemId}`;
        }
    }

    // ------------------------------------------------------------------
    // Availability Strip Popover
    // ------------------------------------------------------------------

    async openAvailabilityStrip(button) {
        const originalHtml = button.innerHTML;
        button.classList.add('btn-loading');
        button.innerHTML =
            '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span> Loading…';
        button.disabled = true;

        try {
            const item = {
                id: parseInt(button.dataset.itemId, 10),
                type: button.dataset.itemType,
                name: button.dataset.itemName,
                availableQty: parseInt(button.dataset.itemAvailableQty || 0, 10),
                totalQty: parseInt(button.dataset.itemTotalQty || 0, 10),
            };

            const raw = await this.fetchWeekAvailability(item);
            const days = this.reduceToWeek(raw, item);
            const html = this.renderStrip(days, item);

            this.disposeExistingPopover(button);

            const popover = new bootstrap.Popover(button, {
                html: true,
                sanitize: false,
                trigger: 'manual',
                placement: 'bottom',
                container: 'body',
                customClass: 'avail-strip-popover',
                content: html,
            });
            popover.show();

            // Wire interactions after Bootstrap injects the DOM.
            setTimeout(() => {
                const popoverEl = document.querySelector('.avail-strip-popover');
                if (popoverEl) this.attachStripBehavior(popoverEl, days, item, button);
            }, 0);

            // Dispose only AFTER the hide transition finishes.
            const onHidden = () => {
                button.removeEventListener('hidden.bs.popover', onHidden);
                document.removeEventListener('click', onOutsideClick);
                popover.dispose();
            };
            const onOutsideClick = (e) => {
                if (!button.contains(e.target) &&
                    !e.target.closest('.avail-strip-popover')) {
                    popover.hide();
                }
            };

            button.addEventListener('hidden.bs.popover', onHidden);
            setTimeout(() => document.addEventListener('click', onOutsideClick), 0);
        } catch (err) {
            console.error('Availability strip error:', err);
            this.showToast('Could not load availability. Try again.', 'error');
        } finally {
            button.classList.remove('btn-loading');
            button.innerHTML = originalHtml;
            button.disabled = false;
        }
    }

    disposeExistingPopover(button) {
        const existing = bootstrap.Popover.getInstance(button);
        if (existing) existing.dispose();
        document.querySelectorAll('.avail-strip-popover').forEach((el) => el.remove());
    }

    async fetchWeekAvailability(item) {
        const start = new Date();
        const iso = (d) => {
            const y = d.getFullYear();
            const m = String(d.getMonth() + 1).padStart(2, '0');
            const day = String(d.getDate()).padStart(2, '0');
            return `${y}-${m}-${day}`;
        };
        const startIso = iso(start);
        const endIso = iso(new Date(start.getTime() + 6 * 86400000));

        if (item.type === 'equipment') {
            return this.fetchData(
                `/api/availability/equipment/${item.id}/week?start_date=${startIso}`,
            );
        }
        return this.fetchData(
            `/api/availability/events?start_date=${startIso}&end_date=${endIso}&facility_id=${item.id}`,
        );
    }

    /**
     * Normalize both endpoint responses to a common 7-day shape:
     *   [{ date, status: 'free'|'partial'|'booked', bookedRanges: [], available?, total? }]
     */
    reduceToWeek(raw, item) {
        const start = new Date();
        start.setHours(0, 0, 0, 0);
        const days = [];
        for (let i = 0; i < 7; i++) {
            const d = new Date(start);
            d.setDate(start.getDate() + i);
            const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
            days.push({
                date: iso,
                status: 'free',
                bookedRanges: [],
                events: [],
                available: null,
                total: null,
            });
        }

        const byDate = Object.fromEntries(days.map((d) => [d.date, d]));

        if (item.type === 'equipment') {
            (raw?.data?.days || []).forEach((row) => {
                const day = byDate[row.date];
                if (!day) return;
                // Server already computed status + bookedRanges — just copy.
                day.status = row.status ?? 'free';
                day.bookedRanges = row.bookedRanges ?? [];
                day.available = row.available ?? 0;
                day.total = item.totalQty || 0;

                // Populate event cards for this day.
                (row.conflicts || []).forEach((c) => {
                    const sched = c.schedule || {};
                    day.events.push({
                        name: c.name || 'Event',
                        source: c.source,
                        badge: c.source === 'requisition'
                            ? 'Reservation'
                            : (c.event_type || 'Event'),
                        badge_color: c.source === 'requisition'
                            ? null  // Reservation uses a fixed bg-primary; null = use default
                            : (c.event_type_color || null),
                        schedule_text: this.fmtRange(sched),
                    });
                });
            });
            return days;
        }

        // Facilities: expand each booking across every day it spans.
        const records = [
            ...(raw?.data?.requisitions || []).map((r) => ({ ...r, _source: 'requisition' })),
            ...(raw?.data?.calendar_events || []).map((r) => ({ ...r, _source: 'calendar_event' })),
        ];

        records.forEach((rec) => {
            const recStart = new Date(rec.start_date + 'T00:00:00');
            const recEnd = new Date(rec.end_date + 'T00:00:00');

            // All-day records use exclusive end_date: [start, end) blocks only
            // start_date. Timed records iterate through end_date inclusively.
            const dayIterEnd = rec.all_day ? recStart.getTime() : recEnd.getTime();

            for (let t = recStart.getTime(); t <= dayIterEnd; t += 86400000) {
                const d = new Date(t);
                const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                const day = byDate[iso];
                if (!day) continue;

                if (rec.all_day) {
                    day.status = 'booked';
                    day.bookedRanges = [{ from: '00:00:00', to: '23:59:59' }];
                } else {
                    if (day.status !== 'booked') day.status = 'partial';
                    day.bookedRanges.push({
                        from: rec.start_time || '00:00:00',
                        to: rec.end_time || '23:59:59',
                    });
                }

                day.events.push({
                    name: rec._source === 'requisition'
                        ? (rec.title || 'Reservation')
                        : (rec.event_name || 'Event'),
                    source: rec._source,
                    badge: rec._source === 'requisition'
                        ? 'Reservation'
                        : (rec.event_type || 'Event'),
                    badge_color: rec._source === 'requisition'
                        ? null
                        : (rec.event_type_color || null),
                    schedule_text: this.fmtRange(rec),
                });
            }
        });

        return days;
    }

    renderStrip(days, item) {
        const isEq = item.type === 'equipment';
        const isSelected = this.selectedItems.some(
            (s) =>
                s.type === item.type &&
                parseInt(item.type === 'equipment' ? s.equipment_id : s.facility_id, 10) === item.id,
        );

        const pills = days
            .map((d, i) => {
                const dt = new Date(d.date + 'T00:00:00');
                const dow = dt.toLocaleDateString('en-US', { weekday: 'short' });
                const dom = dt.getDate();
                const qtyBadge = isEq && d.available !== null
                    ? `<span class="qty">${d.available}/${d.total}</span>`
                    : '';
                return `
                    <button type="button" class="day-pill ${d.status}" data-idx="${i}">
                        <span class="dow">${dow}</span>
                        <span class="dom">${dom}</span>
                        <span class="dot"></span>
                        ${qtyBadge}
                    </button>`;
            })
            .join('');

        const qtyInput = (isEq && !isSelected)
            ? `<input type="number" class="form-control form-control-sm" id="stripQty" value="1" min="1" style="max-width:70px;">`
            : '';

        const actionBtn = isSelected
            ? `<button class="btn btn-danger btn-sm flex-fill" id="stripRemoveBtn">Remove from form</button>`
            : `<button class="btn btn-primary btn-sm flex-fill" id="stripAddBtn" disabled>Add to form</button>`;

        return `
            <div class="avail-strip p-2" style="min-width:300px;">
                <div class="d-flex justify-content-between align-items-center mb-2">
                    <small class="text-muted fw-semibold">Next 7 days</small>
                </div>
                <div class="day-row mb-3">${pills}</div>
                <div class="detail-panel border rounded bg-light p-2">
                    <span class="text-muted">Select a day to see details.</span>
                </div>
                <div class="d-flex gap-2 mt-3 align-items-center">
                    ${qtyInput}
                    ${actionBtn}
                </div>
            </div>`;
    }

    attachStripBehavior(popoverEl, days, item, triggerButton) {
        const pills = popoverEl.querySelectorAll('.day-pill');
        const detail = popoverEl.querySelector('.detail-panel');
        const qtyInput = popoverEl.querySelector('#stripQty');
        const addBtn = popoverEl.querySelector('#stripAddBtn');
        const removeBtn = popoverEl.querySelector('#stripRemoveBtn');
        let selectedIdx = null;

        const fmt = (hms) => {
            const [h, m] = hms.split(':').map(Number);
            const ampm = h >= 12 ? 'PM' : 'AM';
            const hr = h % 12 || 12;
            return `${hr}:${String(m).padStart(2, '0')} ${ampm}`;
        };

        const renderDetail = () => {
            if (selectedIdx === null) {
                detail.innerHTML = '<span class="text-muted">Select a day to see details.</span>';
                if (addBtn) addBtn.disabled = true;
                return;
            }
            const d = days[selectedIdx];
            const dt = new Date(d.date + 'T00:00:00');
            const label = dt.toLocaleDateString('en-US', {
                weekday: 'long', month: 'short', day: 'numeric',
            });

            const cards = (d.events || []).map((ev) => {
                const badgeStyle = ev.badge_color
                    ? `style="background-color:${ev.badge_color};"`
                    : '';
                const badgeClass = ev.badge_color ? '' : (ev.source === 'requisition' ? 'bg-primary' : 'bg-secondary');
                return `
                    <div class="border rounded p-2 bg-white">
                        <div class="fw-semibold" style="font-size:.85rem;">${this.escapeHtml(ev.name)}</div>
                        <span class="badge ${badgeClass} mt-1" ${ev.badge_color ? `style="background-color:${ev.badge_color};font-size:.65rem;"` : `style="font-size:.65rem;"`}>${this.escapeHtml(ev.badge)}</span>
                        <div class="text-muted mt-1" style="font-size:.75rem;">${this.escapeHtml(ev.schedule_text)}</div>
                    </div>`;
            }).join('');

            const body = cards || '<div class="text-muted small">No bookings for this day.</div>';

            detail.innerHTML = `
                <div class="fw-semibold mb-2">${label}</div>
                <div class="d-flex flex-column gap-2">${body}</div>`;

            if (d.status === 'booked') {
                if (addBtn) addBtn.disabled = true;
            } else {
                if (addBtn) addBtn.disabled = false;
                if (qtyInput) qtyInput.max = d.available ?? 1;
            }
        };

        pills.forEach((pill) => {
            pill.addEventListener('click', () => {
                selectedIdx = parseInt(pill.dataset.idx, 10);
                pills.forEach((p) => p.classList.remove('selected'));
                pill.classList.add('selected');
                renderDetail();
            });
        });

        const closePopover = () => {
            const inst = bootstrap.Popover.getInstance(triggerButton);
            if (inst) inst.hide();
        };

        if (addBtn) {
            addBtn.addEventListener('click', async () => {
                if (selectedIdx === null) return;
                const qty = item.type === 'equipment'
                    ? Math.max(1, parseInt(qtyInput?.value || 1, 10))
                    : 1;
                try {
                    await this.addToForm(item.id, item.type, qty);
                    await this.fetchSelectedItems();
                    localStorage.setItem('formUpdated', Date.now().toString());
                    closePopover();
                } catch (err) {
                    this.showToast(err.message || 'Failed to add item.', 'error');
                }
            });
        }

        if (removeBtn) {
            removeBtn.addEventListener('click', async () => {
                try {
                    await this.removeFromForm(item.id, item.type);
                    await this.fetchSelectedItems();
                    localStorage.setItem('formUpdated', Date.now().toString());
                    closePopover();
                } catch (err) {
                    this.showToast(err.message || 'Failed to remove item.', 'error');
                }
            });
        }
    }
    // Helper method to escape HTML
    escapeHtml(text) {
        if (!text) return "";
        const div = document.createElement("div");
        div.textContent = text;
        return div.innerHTML;
    }
    getPrimaryImage(item) {
        return (
            item.images?.find((img) => img.image_type === "Primary")
                ?.image_url ||
            "https://res.cloudinary.com/dn98ntlkd/image/upload/v1759850278/t4fyv56wog6pglhwvwtn.png"
        );
    }

    truncateText(text, maxLength) {
        if (!text) return "";
        return text.length > maxLength
            ? text.substring(0, maxLength) + "..."
            : text;
    }

        /**
     * Format a schedule record into a compact human string.
     * Examples:
     *   single day, timed:  "Nov 18, 9am - Nov 18, 12pm"
     *   multi day, timed:   "Nov 18, 9am - Nov 20, 5pm"
     *   single day, all-day:"Nov 18 (All Day)"
     *   multi day, all-day: "Nov 18 - Nov 20 (All Day)"
     */
    fmtRange(rec) {
        const fmtDate = (iso) => {
            if (!iso) return '';
            const d = new Date(iso + 'T00:00:00');
            return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
        };
        const fmtTime = (hms) => {
            if (!hms) return '';
            const [h, m] = hms.split(':').map(Number);
            const ampm = h >= 12 ? 'pm' : 'am';
            const hr = h % 12 || 12;
            return m === 0 ? `${hr}${ampm}` : `${hr}:${String(m).padStart(2, '0')}${ampm}`;
        };

        const startDate = fmtDate(rec.start_date);
        const endDate = fmtDate(rec.end_date);
        if (rec.all_day) {
            // All-day: show start_date only. The end_date is the exclusive
            // midnight boundary (Nov 21 00:00 → Nov 22 00:00 = one 24h day),
            // so rendering both dates would misleadingly imply Nov 22 daytime
            // is also booked.
            return `${startDate} (All Day)`;
        }
        const startTime = fmtTime(rec.start_time);
        const endTime = fmtTime(rec.end_time);
        return `${startDate}, ${startTime} - ${endDate}, ${endTime}`;
    }

    async fetchData(url, options = {}) {
        let csrfToken = document.querySelector(
            'meta[name="csrf-token"]',
        )?.content;

        const response = await fetch(url, {
            ...options,
            headers: {
                "X-CSRF-TOKEN": csrfToken,
                "Content-Type": "application/json",
                Accept: "application/json",
                "X-Requested-With": "XMLHttpRequest",
                ...(options.headers || {}),
            },
            credentials: "same-origin",
        });

        if (!response.ok) {
            // Surface the server's human-readable message (e.g. 422 availability gate).
            let message = `HTTP error! status: ${response.status}`;
            try {
                const body = await response.json();
                if (body?.message) message = body.message;
            } catch (_) { /* non-JSON body — keep the generic message */ }
            throw new Error(message);
        }
        return await response.json();
    }
    
    /**
     * Show toast notification - uses external toast.js
     */
    showToast(message, type = "success", duration = 3000) {
        console.log("Showing toast:", message, type); // Debug log
        if (typeof window.showToast === "function") {
            window.showToast(message, type, duration);
        } else {
            // Fallback alert if toast.js isn't loaded
            console.warn("Toast function not available, using alert fallback");
            alert(message);
        }
    }

}

if (typeof module !== "undefined" && module.exports)
    module.exports = BookingCatalog;


