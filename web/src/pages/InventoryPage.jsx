import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { apiUrl } from '../apiClient.js';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useBuOptions } from '../hooks/useBuOptions.js';
import { useInventory } from '../hooks/useInventory.js';

const ALL_BUS_DEST = '__all_bus__';

const CATALOG_ROLES = new Set(['super_admin', 'admin']);
const MOVER_ROLES = new Set(['super_admin', 'admin', 'operator']);

const VIEWS = [
    { id: 'stock', label: 'Stock', icon: 'grid', caption: 'On-hand matrix' },
    { id: 'orders', label: 'Orders', icon: 'clip', caption: 'Placed with vendors' },
    { id: 'receive', label: 'Receive', icon: 'in', caption: 'Vendor intake' },
    { id: 'dispatch', label: 'Dispatch', icon: 'out', caption: 'Ship & transfer' },
    { id: 'ledger', label: 'Ledger', icon: 'list', caption: 'Movement history' },
    { id: 'count', label: 'Count', icon: 'count', caption: 'Stock-take a site', adminOnly: true },
    { id: 'vendors', label: 'Vendors', icon: 'truck', caption: 'Suppliers & GST' },
    { id: 'catalog', label: 'Catalog', icon: 'tag', caption: 'Materials & sites', adminOnly: true },
    { id: 'consumption', label: 'Consumption', icon: 'chart', caption: 'Monthly by BU', superOnly: true }
];

function fmt(n) {
    return Number(n || 0).toLocaleString();
}

// Rupees with paise, Indian grouping: 38,348.32.
function fmtMoney(n) {
    return Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// A material's catalog rate as a number, or null when none is set (the API
// returns NUMERIC columns as strings).
function rateOf(m) {
    return m && m.rate != null && m.rate !== '' ? Number(m.rate) : null;
}

function balanceKey(materialId, locationId) {
    return `${materialId}|${locationId}`;
}

function kindLabel(kind) {
    if (kind === 'business_unit') return 'BU';
    if (kind === 'store') return 'Store';
    if (kind === 'lab') return 'Lab';
    return kind;
}

function kindDot(kind) {
    return kind === 'business_unit' ? 'bu' : kind === 'store' ? 'store' : 'lab';
}

// Stock is physical, so a balance never reads below zero; a ledger that has
// dispatched more than it received shows as empty, not as a debt.
function useBalanceMap(balances) {
    return useMemo(() => {
        const map = new Map();
        for (const b of balances) map.set(balanceKey(b.material_id, b.location_id), Math.max(0, Number(b.on_hand) || 0));
        return map;
    }, [balances]);
}

// Cells whose running balance was ever above zero. An API without the
// ever_positive field counts every recorded cell as stocked.
function useEverStockedSet(balances) {
    return useMemo(() => {
        const set = new Set();
        for (const b of balances) {
            if (b.ever_positive ?? true) set.add(balanceKey(b.material_id, b.location_id));
        }
        return set;
    }, [balances]);
}

// Compact inline icon set — keeps the nav/summary legible without a dependency.
function Icon({ name, className }) {
    const p = {
        width: 16,
        height: 16,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        className
    };
    switch (name) {
        case 'grid':
            return (<svg {...p}><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /></svg>);
        case 'in':
            return (<svg {...p}><path d="M12 3v12" /><path d="m7 10 5 5 5-5" /><path d="M5 21h14" /></svg>);
        case 'out':
            return (<svg {...p}><path d="M12 21V9" /><path d="m7 14 5-5 5 5" /><path d="M5 3h14" /></svg>);
        case 'list':
            return (<svg {...p}><path d="M8 6h13" /><path d="M8 12h13" /><path d="M8 18h13" /><path d="M3 6h.01" /><path d="M3 12h.01" /><path d="M3 18h.01" /></svg>);
        case 'tag':
            return (<svg {...p}><path d="M3 7v5l9 9 5-5-9-9H3z" /><circle cx="7" cy="11" r="1.4" /></svg>);
        case 'truck':
            return (<svg {...p}><path d="M3 6h11v9H3z" /><path d="M14 9h4l3 3v3h-7z" /><circle cx="7" cy="18" r="1.6" /><circle cx="17.5" cy="18" r="1.6" /></svg>);
        case 'box':
            return (<svg {...p}><path d="M21 8 12 3 3 8l9 5 9-5z" /><path d="M3 8v8l9 5 9-5V8" /><path d="M12 13v8" /></svg>);
        case 'clip':
            return (<svg {...p}><path d="M9 4h6a1 1 0 0 1 1 1v1h2a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h2V5a1 1 0 0 1 1-1z" /><path d="M9 4v3h6V4" /><path d="M9 12h6" /><path d="M9 16h4" /></svg>);
        case 'file':
            return (<svg {...p}><path d="M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V8z" /><path d="M14 3v5h5" /></svg>);
        case 'warn':
            return (<svg {...p}><path d="M12 9v4" /><path d="M12 17h.01" /><path d="M10.3 3.9 2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /></svg>);
        case 'chart':
            return (<svg {...p}><path d="M4 20V10" /><path d="M10 20V4" /><path d="M16 20v-8" /><path d="M22 20H2" /></svg>);
        case 'more':
            return (<svg {...p}><circle cx="5" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="19" cy="12" r="1.2" /></svg>);
        case 'count':
            return (<svg {...p}><path d="M9 4h6a1 1 0 0 1 1 1v1h2a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h2V5a1 1 0 0 1 1-1z" /><path d="m9 13 2 2 4-4" /></svg>);
        default:
            return null;
    }
}

const BOTTOM_PRIMARY = ['stock', 'receive', 'dispatch', 'ledger'];

function BottomTabs({ views, view, onPick }) {
    const [moreOpen, setMoreOpen] = useState(false);
    const primary = BOTTOM_PRIMARY.map((id) => views.find((v) => v.id === id)).filter(Boolean);
    const rest = views.filter((v) => !BOTTOM_PRIMARY.includes(v.id));
    const inMore = rest.some((v) => v.id === view);
    const pick = (id) => {
        setMoreOpen(false);
        onPick(id);
        window.scrollTo({ top: 0 });
    };
    return (
        <>
            <nav className="inv-bottom-tabs" aria-label="Inventory views">
                {primary.map((v) => (
                    <button
                        key={v.id}
                        type="button"
                        className={view === v.id ? 'is-active' : undefined}
                        aria-current={view === v.id ? 'page' : undefined}
                        onClick={() => pick(v.id)}
                    >
                        <Icon name={v.icon} />
                        <span>{v.label}</span>
                    </button>
                ))}
                {rest.length > 0 && (
                    <button
                        type="button"
                        className={inMore || moreOpen ? 'is-active' : undefined}
                        aria-expanded={moreOpen ? 'true' : 'false'}
                        onClick={() => setMoreOpen((o) => !o)}
                    >
                        <Icon name="more" />
                        <span>{inMore ? rest.find((v) => v.id === view).label : 'More'}</span>
                    </button>
                )}
            </nav>
            {moreOpen && (
                <div className="inv-more-sheet" role="dialog" aria-label="More views" onClick={() => setMoreOpen(false)}>
                    <div className="inv-more-panel" onClick={(e) => e.stopPropagation()}>
                        {rest.map((v) => (
                            <button
                                key={v.id}
                                type="button"
                                className={view === v.id ? 'is-active' : undefined}
                                onClick={() => pick(v.id)}
                            >
                                <Icon name={v.icon} />
                                <span className="inv-more-label">{v.label}</span>
                                <span className="inv-more-cap">{v.caption}</span>
                            </button>
                        ))}
                    </div>
                </div>
            )}
        </>
    );
}

// Section rule: kicker number, title, caption on the left; tools on the right.
function SectionHead({ index, title, caption, children }) {
    return (
        <div className="inv-sechead">
            <div className="inv-sechead-text">
                <h2 className="inv-sechead-title">
                    {index && <span className="inv-sechead-n">{index}</span>}
                    {title}
                </h2>
                {caption && <p className="inv-sechead-cap">{caption}</p>}
            </div>
            {children && <div className="inv-sechead-tools">{children}</div>}
        </div>
    );
}

// Numbered form movement — breaks a long form into scannable editorial blocks.
function FormStep({ n, title, hint, children }) {
    return (
        <fieldset className="inv-fs">
            <legend className="inv-fs-head">
                <span className="inv-fs-n">{n}</span>
                <span className="inv-fs-title">{title}</span>
                {hint && <span className="inv-fs-hint">{hint}</span>}
            </legend>
            <div className="inv-fs-grid">{children}</div>
        </fieldset>
    );
}

function todayDateInput() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Local calendar date → ISO; noon avoids timezone day-shift. */
function dateInputToIso(dateStr) {
    if (!dateStr) return undefined;
    const d = new Date(`${dateStr}T12:00:00`);
    if (Number.isNaN(d.getTime())) return undefined;
    return d.toISOString();
}

/**
 * Searchable location picker with inline “+ Add new …” create.
 * `groups` = [{ label, items }]; `specialOptions` = [{ value, label }] (e.g. All BUs).
 */
function LocationCombobox({
    value,
    onChange,
    locations = [],
    groups = null,
    specialOptions = [],
    placeholder = '— select —',
    required = false,
    allowCreate = true,
    defaultKind = 'business_unit',
    createLocation,
    reload,
    disabled = false
}) {
    const rootRef = useRef(null);
    const inputRef = useRef(null);
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [creating, setCreating] = useState(false);
    const [createErr, setCreateErr] = useState(null);

    const selectedSpecial = specialOptions.find((o) => o.value === value) || null;
    const selectedLoc = locations.find((l) => l.id === value) || null;
    const displayLabel = selectedSpecial
        ? selectedSpecial.label
        : selectedLoc
            ? selectedLoc.name
            : '';

    const q = query.trim().toLowerCase();

    const filteredSpecial = specialOptions.filter(
        (o) => !q || o.label.toLowerCase().includes(q)
    );

    const filteredGroups = useMemo(() => {
        const source = groups
            ? groups
            : locations.length
                ? [{ label: null, items: locations }]
                : [];
        return source
            .map((g) => ({
                label: g.label,
                // Codes match too: operators know sites as AGRA or Dl0298.
                items: (g.items || []).filter(
                    (l) =>
                        !q ||
                        l.name.toLowerCase().includes(q) ||
                        String(l.bu_code || '').toLowerCase().includes(q) ||
                        String(l.client_code || '').toLowerCase().includes(q)
                )
            }))
            .filter((g) => g.items.length > 0);
    }, [groups, locations, q]);

    const flatMatches = filteredGroups.flatMap((g) => g.items);
    const exactNameMatch = [...locations, ...specialOptions.map((o) => ({ name: o.label }))].some(
        (l) => l.name && l.name.trim().toLowerCase() === q
    );
    const canAdd =
        allowCreate &&
        Boolean(createLocation) &&
        q.length > 0 &&
        !exactNameMatch &&
        !creating;

    useEffect(() => {
        if (!open) return undefined;
        function onDoc(e) {
            if (rootRef.current && !rootRef.current.contains(e.target)) {
                setOpen(false);
                setQuery('');
                setCreateErr(null);
            }
        }
        document.addEventListener('mousedown', onDoc);
        return () => document.removeEventListener('mousedown', onDoc);
    }, [open]);

    function openMenu() {
        if (disabled) return;
        setOpen(true);
        setQuery('');
        setCreateErr(null);
        requestAnimationFrame(() => {
            if (inputRef.current) inputRef.current.focus();
        });
    }

    function pick(next) {
        onChange(next);
        setOpen(false);
        setQuery('');
        setCreateErr(null);
    }

    async function onAddNew() {
        const name = query.trim();
        if (!name || !createLocation) return;
        setCreating(true);
        setCreateErr(null);
        try {
            const res = await createLocation({ name, kind: defaultKind });
            const loc = res && res.location ? res.location : res;
            if (reload) await reload();
            if (loc && loc.id) onChange(loc.id);
            setOpen(false);
            setQuery('');
        } catch (e) {
            setCreateErr(String(e.message || e));
        } finally {
            setCreating(false);
        }
    }

    const showEmpty = filteredSpecial.length === 0 && flatMatches.length === 0 && !canAdd;
    const keyOptions = [...filteredSpecial.map((o) => ({ value: o.value })), ...flatMatches.map((l) => ({ value: l.id }))];
    const keys = useComboKeys(
        keyOptions,
        (o) => pick(o.value),
        () => {
            setOpen(false);
            setQuery('');
        }
    );
    let optIdx = -1;
    const hl = () => {
        optIdx += 1;
        return optIdx === keys.active ? ' is-hl' : '';
    };

    return (
        <div className={`inv-combo${open ? ' is-open' : ''}${disabled ? ' is-disabled' : ''}`} ref={rootRef}>
            {open ? (
                <input
                    ref={inputRef}
                    className="inv-combo-input"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    // Enter picks the highlighted match. Adding a new location
                    // is only ever an explicit click on "+ Add new".
                    onKeyDown={keys.onKeyDown}
                    placeholder={displayLabel || 'Type to search…'}
                    disabled={disabled || creating}
                    aria-autocomplete="list"
                    aria-expanded="true"
                    role="combobox"
                    autoComplete="off"
                />
            ) : (
                <button
                    type="button"
                    className={`inv-combo-trigger${value ? '' : ' is-placeholder'}`}
                    onClick={openMenu}
                    disabled={disabled}
                    aria-haspopup="listbox"
                    aria-expanded="false"
                >
                    {displayLabel || placeholder}
                </button>
            )}
            {/* Keep a native required check for form submit when closed empty */}
            {required && (
                <input
                    className="inv-combo-required"
                    tabIndex={-1}
                    value={value || ''}
                    onChange={() => {}}
                    required
                    aria-hidden="true"
                />
            )}
            {open && (
                <div className="inv-combo-menu" role="listbox">
                    {filteredSpecial.map((o) => (
                        <button
                            key={o.value}
                            type="button"
                            className={`inv-combo-option${o.value === value ? ' is-active' : ''}${hl()}`}
                            role="option"
                            aria-selected={o.value === value}
                            onClick={() => pick(o.value)}
                        >
                            {o.label}
                        </button>
                    ))}
                    {filteredGroups.map((g) => (
                        <div key={g.label || '_'} className="inv-combo-group">
                            {g.label && <div className="inv-combo-group-label">{g.label}</div>}
                            {g.items.map((l) => (
                                <button
                                    key={l.id}
                                    type="button"
                                    className={`inv-combo-option${l.id === value ? ' is-active' : ''}${hl()}`}
                                    role="option"
                                    aria-selected={l.id === value}
                                    onClick={() => pick(l.id)}
                                >
                                    <span>{l.name}</span>
                                    {l.bu_code && l.bu_code.toLowerCase() !== l.name.toLowerCase() && (
                                        <span className="inv-combo-kind">{l.bu_code}</span>
                                    )}
                                    {l.kind === 'lab' && <span className="inv-combo-kind">lab</span>}
                                </button>
                            ))}
                        </div>
                    ))}
                    {canAdd && (
                        <button
                            type="button"
                            className="inv-combo-option inv-combo-add"
                            onClick={onAddNew}
                            disabled={creating}
                        >
                            <span>+ Add new &ldquo;{query.trim()}&rdquo;</span>
                            <span className="inv-combo-new-badge">{creating ? '…' : 'NEW'}</span>
                        </button>
                    )}
                    {showEmpty && (
                        <div className="inv-combo-empty">No locations match</div>
                    )}
                    {createErr && <div className="inv-combo-err">{createErr}</div>}
                </div>
            )}
        </div>
    );
}

// Any dispatch row (recent list, ledger, the save toast) can open the
// challan dialog for its batch.
const ChallanContext = createContext(null);

function ChallanButton({ movementId, label = 'Challan' }) {
    const open = useContext(ChallanContext);
    if (!open || !movementId) return null;
    return (
        <button type="button" className="chip chip-tool inv-challan-btn" onClick={() => open(movementId)}>
            {label}
        </button>
    );
}

const CHALLAN_FIELDS = [
    { key: 'transport', label: 'Transport', placeholder: 'By hand, courier name…' },
    { key: 'gr_no', label: 'GR/RR No.', placeholder: 'Courier docket / LR number' },
    { key: 'vehicle_no', label: 'Vehicle No.' },
    { key: 'station', label: 'Station' },
    { key: 'eway_bill', label: 'E-Way Bill No.' },
    { key: 'party_licence', label: 'Party D.L. No.' },
    { key: 'contact_name', label: 'Contact person' },
    { key: 'contact_phone', label: 'Contact phone' }
];

// A delivery site's saved details, as challan fields.
function siteDetails(site) {
    if (!site) return {};
    const out = {};
    if (site.address) out.party_address = site.address;
    if (site.licence_no) out.party_licence = site.licence_no;
    if (site.contact_name) out.contact_name = site.contact_name;
    if (site.contact_phone) out.contact_phone = site.contact_phone;
    return out;
}

/**
 * Transport details for a dispatch's challan, then print the challan (for
 * the courier) or the receiving slip (for the receiving site). The running
 * number is taken on the first print and kept for every reprint.
 */
function ChallanDialog({ movementId, inventory, onClose }) {
    const [loading, setLoading] = useState(true);
    const [existing, setExisting] = useState(null);
    const [details, setDetails] = useState({});
    const [fromSite, setFromSite] = useState(false);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    const firstRef = useRef(null);

    useEffect(() => {
        let alive = true;
        inventory
            .findChallan(movementId)
            .then((j) => {
                if (!alive) return;
                // Start from the delivery site's saved details; what this
                // challan already recorded wins.
                if (j.challan) {
                    setExisting(j.challan);
                    setDetails({ ...siteDetails(j.challan.to), ...(j.challan.details || {}) });
                } else {
                    setDetails(siteDetails(j.site));
                    setFromSite(Boolean(j.site && j.site.address));
                }
            })
            .catch((e) => alive && setErr(String(e.message || e)))
            .finally(() => alive && setLoading(false));
        return () => {
            alive = false;
        };
    }, [inventory, movementId]);

    useEffect(() => {
        if (!loading && firstRef.current) firstRef.current.focus();
    }, [loading]);

    useEffect(() => {
        const onKey = (e) => {
            if (e.key === 'Escape') onClose();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [onClose]);

    const set = (k, v) => setDetails((d) => ({ ...d, [k]: v }));

    async function run(kind) {
        setBusy(true);
        setErr(null);
        try {
            const j = await inventory.saveChallan(movementId, details);
            setExisting(j.challan);
            await inventory.downloadChallanPdf(j.challan, kind);
        } catch (e) {
            setErr(String(e.message || e));
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className="cmdk-root" onMouseDown={onClose}>
            <div
                className="inv-challan nexus-card"
                role="dialog"
                aria-modal="true"
                aria-labelledby="inv-challan-title"
                onMouseDown={(e) => e.stopPropagation()}
            >
                <div className="inv-challan-head">
                    <div>
                        <p className="eyebrow-lite">Dispatch paperwork</p>
                        <h2 id="inv-challan-title" className="inv-challan-title">
                            {existing ? `Challan No. ${existing.number}` : 'New challan'}
                        </h2>
                        <p className="muted small">
                            {existing
                                ? `${existing.from ? existing.from.name : ''} → ${existing.to ? existing.to.name : ''} · ${existing.lines.length} item${existing.lines.length === 1 ? '' : 's'}`
                                : 'A running number is given the first time you print.'}
                        </p>
                    </div>
                    <button type="button" className="chip chip-tool" onClick={onClose}>
                        Close
                    </button>
                </div>
                {loading ? (
                    <p className="muted">Loading…</p>
                ) : (
                    <form
                        className="inv-challan-form"
                        onSubmit={(e) => {
                            e.preventDefault();
                            run('challan');
                        }}
                    >
                        <label className="inv-challan-wide">
                            Party address{fromSite ? ' · from the delivery site' : ''}
                            <textarea
                                ref={firstRef}
                                rows={3}
                                value={details.party_address || ''}
                                onChange={(e) => set('party_address', e.target.value)}
                                placeholder="Receiving site's full address, as the courier should see it"
                            />
                        </label>
                        {CHALLAN_FIELDS.map((f) => (
                            <label key={f.key}>
                                {f.label}
                                <input value={details[f.key] || ''} placeholder={f.placeholder || ''} onChange={(e) => set(f.key, e.target.value)} />
                            </label>
                        ))}
                        {err && <p className="login-err inv-challan-wide" role="alert">{err}</p>}
                        <div className="inv-challan-actions inv-challan-wide">
                            <button type="submit" className="btn-primary" disabled={busy}>
                                {busy ? 'Preparing…' : 'Download challan'}
                            </button>
                            <button type="button" className="chip chip-tool" disabled={busy} onClick={() => run('slip')}>
                                Download receiving slip
                            </button>
                        </div>
                        <p className="muted small inv-challan-wide">
                            The challan travels with the goods. The receiving slip is for the site to fill in what
                            arrived and sign. Both download as A4 PDFs, ready to print or share.
                        </p>
                    </form>
                )}
            </div>
        </div>
    );
}

export function InventoryPage() {
    const { user, authRequired } = useAuth();
    const inventory = useInventory();
    // The open tab lives in the URL (?tab=ledger): a refresh or a PWA relaunch
    // keeps the place, and Back steps through tabs instead of leaving the app.
    const [searchParams, setSearchParams] = useSearchParams();
    const tabParam = searchParams.get('tab');
    // Deep links (from search): ?q= filters Stock; ?location= / ?material=
    // filter the Ledger. Each remounts its view so the filter applies once.
    const urlQ = searchParams.get('q') || '';
    const urlLocation = searchParams.get('location') || '';
    const urlMaterial = searchParams.get('material') || '';
    const setView = useCallback(
        (v) => {
            if (v === (searchParams.get('tab') || 'stock')) return;
            setSearchParams(v === 'stock' ? {} : { tab: v });
        },
        [searchParams, setSearchParams]
    );
    const [flash, setFlash] = useState(null);
    const [seeding, setSeeding] = useState(false);

    const role = user ? user.role : null;
    const canManageCatalog = !authRequired || (role && CATALOG_ROLES.has(role));
    const canMove = !authRequired || (role && MOVER_ROLES.has(role));
    const isSuperAdmin = role === 'super_admin';

    // Saves report in a toast by the action, not a banner at the top of the
    // page. A save that wrote a few ledger rows can be undone from it (each
    // row is voided); bigger batches point to the Ledger instead.
    const showFlash = useCallback((msg, opts = {}) => {
        const ids = Array.isArray(opts.undoIds) ? opts.undoIds.filter(Boolean) : [];
        const undoIds = ids.length > 0 && ids.length <= UNDO_MAX_ROWS ? ids : null;
        setFlash({ text: msg, undoIds, challanFor: opts.challanFor || null, n: Date.now() });
        window.clearTimeout(showFlash._t);
        showFlash._t = window.setTimeout(() => setFlash(null), undoIds || opts.challanFor ? 12000 : 5000);
    }, []);
    const [undoing, setUndoing] = useState(false);
    const [challanFor, setChallanFor] = useState(null);
    const openChallan = useCallback((movementId) => setChallanFor(movementId), []);
    const undoFlash = useCallback(async () => {
        if (!flash || !flash.undoIds) return;
        window.clearTimeout(showFlash._t);
        setUndoing(true);
        try {
            for (const id of flash.undoIds) await inventory.voidMovement(id);
            await inventory.reload();
            showFlash(`Undone: ${fmt(flash.undoIds.length)} entr${flash.undoIds.length === 1 ? 'y' : 'ies'} voided.`);
        } catch (e) {
            showFlash(`Couldn’t undo: ${e.message || e}. Void it from the Ledger instead.`);
        } finally {
            setUndoing(false);
        }
    }, [flash, inventory, showFlash]);

    const activeMaterials = inventory.materials.filter((m) => m.active);
    const activeLocations = inventory.locations.filter((l) => l.active);
    const hasStore = activeLocations.some((l) => l.kind === 'store');
    const isFresh = !inventory.loading && activeMaterials.length === 0 && activeLocations.length === 0;

    const handleSeed = useCallback(async () => {
        setSeeding(true);
        try {
            const r = await inventory.seedDefaults();
            await inventory.reload();
            showFlash(
                `Starter catalog ready — added ${fmt(r.materialsAdded)} materials and a Central Store. Use Receive to add stock.`
            );
            setView('stock');
        } catch (e) {
            showFlash(String(e.message || e));
        } finally {
            setSeeding(false);
        }
    }, [inventory, showFlash]);

    const visibleViews = VIEWS.filter(
        (v) => (!v.adminOnly || canManageCatalog) && (!v.superOnly || isSuperAdmin)
    );
    // An unknown or not-permitted tab in the URL falls back to Stock.
    const view = visibleViews.some((v) => v.id === tabParam) ? tabParam : 'stock';

    // A purchase order handed to the Receive view pre-fills it; cleared once
    // the receipt is recorded or the operator abandons it.
    const [receiveOrder, setReceiveOrder] = useState(null);
    // A figure can open a view pre-filtered; the preset remounts that view
    // (via its key) so the filter applies once and stays editable after.
    const [preset, setPreset] = useState(null);
    const goto = useCallback((v, opts) => {
        if (v === 'receive' && opts && opts.order) setReceiveOrder(opts.order);
        setPreset(opts && opts.preset ? { view: v, n: Date.now(), ...opts.preset } : null);
        setView(v);
    }, [setView]);
    const presetFor = (v) => (preset && preset.view === v ? preset : null);

    return (
        <ChallanContext.Provider value={canMove ? openChallan : null}>
        {challanFor && <ChallanDialog movementId={challanFor} inventory={inventory} onClose={() => setChallanFor(null)} />}
        <main className="inv-shell">
            <header className={`inv-masthead${view === 'stock' ? '' : ' inv-masthead--compact'}`}>
                <div className="inv-masthead-lede">
                    <p className="inv-kicker">Materials · Stellar Matter</p>
                    <h1 className="inv-title">Inventory Tracker</h1>
                </div>
                <div className="inv-masthead-deck">
                    <p className="inv-deck">
                        Receipts add stock to the central store; dispatches move it to a business unit
                        or lab and deduct automatically.
                    </p>
                    <p className="inv-deck-note">
                        Balances derive from an append-only ledger, so they never drift.
                    </p>
                </div>
            </header>

            <div className={`inv-refresh-bar${inventory.refreshing ? ' is-active' : ''}`} aria-hidden="true" />
            {flash && (
                <div className="inv-toast" role="status" key={flash.n}>
                    <span>{flash.text}</span>
                    {flash.challanFor && (
                        <button type="button" className="inv-toast-btn" onClick={() => openChallan(flash.challanFor)}>
                            Challan
                        </button>
                    )}
                    {flash.undoIds && (
                        <button type="button" className="inv-toast-btn" onClick={undoFlash} disabled={undoing}>
                            {undoing ? 'Undoing…' : 'Undo'}
                        </button>
                    )}
                    <button type="button" className="inv-toast-x" aria-label="Dismiss" onClick={() => setFlash(null)}>
                        ×
                    </button>
                </div>
            )}
            {inventory.error && <div className="results-error nexus-card">{inventory.error}</div>}

            {inventory.loading ? (
                <div className="inv-loading muted">Loading inventory…</div>
            ) : isFresh ? (
                <OnboardingBoard
                    canManageCatalog={canManageCatalog}
                    seeding={seeding}
                    onSeed={handleSeed}
                    onManual={() => goto('catalog')}
                />
            ) : (
                <>
                    {/* The glance strip belongs to the overview. On a working
                        view (receive, dispatch, ledger…) it only pushes the
                        first field below the fold — a whole screen on a phone. */}
                    {view === 'stock' && (
                        <FiguresStrip
                            summary={inventory.summary}
                            materials={inventory.materials}
                            locations={inventory.locations}
                            balances={inventory.balances}
                            fetchMovements={inventory.fetchMovements}
                            fetchOrders={inventory.fetchOrders}
                            onLowStock={() => goto('stock', { preset: { lowOnly: true } })}
                            onToday={() =>
                                goto('ledger', { preset: { from: todayDateInput(), to: todayDateInput(), hideVoided: true } })
                            }
                            onOrders={() => goto('orders')}
                        />
                    )}

                    <nav className="inv-index" role="tablist" aria-label="Inventory views">
                        {visibleViews.map((v, i) => (
                            <button
                                key={v.id}
                                type="button"
                                role="tab"
                                aria-selected={view === v.id ? 'true' : 'false'}
                                className={`inv-index-item${view === v.id ? ' active' : ''}`}
                                onClick={(e) => {
                                    setView(v.id);
                                    // The row scrolls when it can't fit; keep the picked tab in view.
                                    e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                                }}
                            >
                                <span className="inv-index-n">{String(i + 1).padStart(2, '0')}</span>
                                <span className="inv-index-body">
                                    <span className="inv-index-label">
                                        <Icon name={v.icon} />
                                        {v.label}
                                    </span>
                                    <span className="inv-index-cap">{v.caption}</span>
                                </span>
                            </button>
                        ))}
                    </nav>

                    {/* Phones: the four everyday views sit under the thumb,
                        the rest behind More. CSS shows this at <=640px only. */}
                    <BottomTabs views={visibleViews} view={view} onPick={setView} />

                    {canManageCatalog && !hasStore && view !== 'catalog' && (
                        <div className="inv-banner">
                            <Icon name="warn" />
                            <span>
                                No central store yet — receipts and dispatches need one.{' '}
                                <button type="button" className="inv-linkbtn" onClick={() => goto('catalog')}>
                                    Add a store in Catalog
                                </button>{' '}
                                or{' '}
                                <button type="button" className="inv-linkbtn" onClick={handleSeed} disabled={seeding}>
                                    {seeding ? 'setting up…' : 'create the starter catalog'}
                                </button>
                                .
                            </span>
                        </div>
                    )}

                    <div className="inv-view">
                        {view === 'stock' && (
                            <StockView
                                key={presetFor('stock') ? presetFor('stock').n : `stock:${urlQ}`}
                                inventory={inventory}
                                showRecorded={isSuperAdmin}
                                onGoto={goto}
                                initialLowOnly={!!(presetFor('stock') && presetFor('stock').lowOnly)}
                                initialQuery={urlQ}
                            />
                        )}
                        {view === 'orders' && (
                            <OrdersView
                                inventory={inventory}
                                canMove={canMove}
                                showRecorded={role === 'super_admin'}
                                onDone={showFlash}
                                onGoto={goto}
                            />
                        )}
                        {view === 'receive' && (
                            <ReceiveView
                                inventory={inventory}
                                canMove={canMove}
                                showRecorded={role === 'super_admin'}
                                onDone={showFlash}
                                onGoto={goto}
                                order={receiveOrder}
                                onOrderConsumed={() => setReceiveOrder(null)}
                            />
                        )}
                        {view === 'dispatch' && (
                            <DispatchView
                                inventory={inventory}
                                canMove={canMove}
                                showRecorded={role === 'super_admin'}
                                onDone={showFlash}
                                onGoto={goto}
                            />
                        )}
                        {view === 'count' && canManageCatalog && <CountView inventory={inventory} onDone={showFlash} />}
                        {view === 'ledger' && (
                            <LedgerView
                                key={presetFor('ledger') ? presetFor('ledger').n : `ledger:${urlLocation}:${urlMaterial}`}
                                initialFilters={
                                    presetFor('ledger')
                                        ? {
                                              from: presetFor('ledger').from || '',
                                              to: presetFor('ledger').to || '',
                                              hideVoided: !!presetFor('ledger').hideVoided
                                          }
                                        : urlLocation || urlMaterial
                                          ? { locationId: urlLocation, materialId: urlMaterial }
                                          : null
                                }
                                inventory={inventory}
                                canMove={canMove}
                                showRecorded={role === 'super_admin'}
                                onDone={showFlash}
                            />
                        )}
                        {view === 'consumption' && isSuperAdmin && <ConsumptionView inventory={inventory} />}
                        {view === 'vendors' && (
                            <VendorsView inventory={inventory} canManageCatalog={canManageCatalog} onDone={showFlash} />
                        )}
                        {view === 'catalog' && canManageCatalog && (
                            <CatalogView inventory={inventory} onDone={showFlash} seeding={seeding} onSeed={handleSeed} />
                        )}
                    </div>
                </>
            )}
        </main>
        </ChallanContext.Provider>
    );
}

// -- Onboarding ------------------------------------------------------------

function OnboardingBoard({ canManageCatalog, seeding, onSeed, onManual }) {
    return (
        <section className="inv-board">
            <div className="inv-board-head">
                <div>
                    <p className="inv-kicker">Getting started</p>
                    <h2 className="inv-board-title">Set up your inventory</h2>
                    <p className="inv-deck">
                        This organisation has no stock catalog yet. Three steps put the ledger to work.
                    </p>
                </div>
                {canManageCatalog ? (
                    <div className="inv-board-actions">
                        <button type="button" className="btn-primary" onClick={onSeed} disabled={seeding}>
                            {seeding ? 'Setting up…' : 'Create starter catalog'}
                        </button>
                        <button type="button" className="chip chip-tool" onClick={onManual} disabled={seeding}>
                            Add manually instead
                        </button>
                    </div>
                ) : (
                    <p className="muted small">No catalog is set up. Ask an admin to create one.</p>
                )}
            </div>

            <ol className="inv-board-steps">
                <li className="inv-board-step">
                    <span className="inv-board-n">01</span>
                    <h3>Create the catalog</h3>
                    <p className="muted small">Materials to track, and a central store to hold them.</p>
                </li>
                <li className="inv-board-step">
                    <span className="inv-board-n">02</span>
                    <h3>Receive stock</h3>
                    <p className="muted small">Record vendor deliveries into the store as packs or units.</p>
                </li>
                <li className="inv-board-step">
                    <span className="inv-board-n">03</span>
                    <h3>Dispatch to BUs / labs</h3>
                    <p className="muted small">Stock deducts automatically as it ships out.</p>
                </li>
            </ol>

            <p className="inv-board-foot muted small">
                The starter catalog adds the standard materials list (letter heads, envelopes, vials,
                tubes, consumables…) and a Central Store. You can edit or add more anytime.
            </p>
        </section>
    );
}

// -- Figures ---------------------------------------------------------------

// The glance strip answers "what needs me" first: what is low, what moved
// today, what is due in. Each figure opens the view it summarises, already
// filtered. Catalog counts stay as quieter context at the end.
function FiguresStrip({ summary, materials, locations, balances, fetchMovements, fetchOrders, onLowStock, onToday, onOrders }) {
    const [today, setToday] = useState(null);
    const [orders, setOrders] = useState(null);

    // Refetch when balances change (every save reloads them).
    useEffect(() => {
        let alive = true;
        fetchMovements({ from: dateInputToIsoDayStart(todayDateInput()), voided: 'exclude', limit: 200 })
            .then((j) => {
                if (!alive) return;
                const rows = j.movements || [];
                const sum = (k) => rows.filter((r) => r.kind === k).reduce((a, r) => a + (Number(r.qty_base) || 0), 0);
                setToday({ count: Number(j.total) || rows.length, inQty: sum('receipt'), outQty: sum('dispatch') });
            })
            .catch(() => alive && setToday(null));
        fetchOrders({ status: 'placed' })
            .then((j) => {
                if (!alive) return;
                const list = j.orders || [];
                const t = todayDateInput();
                const week = shiftDateInput(7);
                setOrders({
                    open: list.length,
                    overdue: list.filter((o) => o.expected_on && o.expected_on < t).length,
                    dueSoon: list.filter((o) => o.expected_on && o.expected_on >= t && o.expected_on <= week).length
                });
            })
            .catch(() => alive && setOrders(null));
        return () => {
            alive = false;
        };
    }, [fetchMovements, fetchOrders, balances]);

    if (!summary) return null;
    const low = summary.low_stock ? summary.low_stock.length : 0;
    const activeMats = (materials || []).filter((m) => m.active);
    const withLevel = activeMats.filter((m) => m.reorder_level > 0).length;
    const activeLocs = Array.isArray(locations) ? locations.filter((l) => l.active) : [];
    const voided = typeof summary.movements_voided === 'number' ? summary.movements_voided : null;

    const lowCap = low
        ? 'tap to see them'
        : withLevel === 0
          ? 'no reorder levels set yet'
          : `${fmt(withLevel)} of ${fmt(activeMats.length)} have a level set`;
    const ordersAlert = !!(orders && orders.overdue > 0);
    let ordersCap = 'placed with vendors';
    if (orders) {
        if (orders.overdue > 0) {
            ordersCap = `${fmt(orders.overdue)} overdue${orders.dueSoon ? ` · ${fmt(orders.dueSoon)} due this week` : ''}`;
        } else if (orders.dueSoon > 0) {
            ordersCap = `${fmt(orders.dueSoon)} due this week`;
        } else {
            ordersCap = orders.open ? 'none due this week' : 'nothing on order';
        }
    }
    let todayCap = 'ledger entries today';
    if (today) todayCap = today.count ? `+${fmt(today.inQty)} in · −${fmt(today.outQty)} out` : 'no entries yet today';

    return (
        <section className="inv-figures" aria-label="Inventory at a glance">
            <button
                type="button"
                className={`inv-figure inv-figure-btn${low ? ' is-alert' : ''}`}
                onClick={low ? onLowStock : undefined}
                disabled={!low}
            >
                <span className="inv-figure-num">{fmt(low)}</span>
                <span className="inv-figure-label">Below reorder</span>
                <span className="inv-figure-cap">{lowCap}</span>
            </button>
            <button type="button" className="inv-figure inv-figure-btn" onClick={onToday}>
                <span className="inv-figure-num">{today ? fmt(today.count) : '—'}</span>
                <span className="inv-figure-label">Moved today</span>
                <span className="inv-figure-cap">{todayCap}</span>
            </button>
            <button
                type="button"
                className={`inv-figure inv-figure-btn${ordersAlert ? ' is-alert' : ''}`}
                onClick={onOrders}
            >
                <span className="inv-figure-num">{orders ? fmt(orders.open) : '—'}</span>
                <span className="inv-figure-label">Open orders</span>
                <span className="inv-figure-cap">{ordersCap}</span>
            </button>
            <div className="inv-figure">
                <span className="inv-figure-num">{fmt(summary.materials)}</span>
                <span className="inv-figure-label">Materials</span>
                <span className="inv-figure-cap">
                    {fmt(activeLocs.length || summary.locations)} locations · {fmt(summary.vendors)} vendors
                </span>
            </div>
            <div className="inv-figure">
                <span className="inv-figure-num">{fmt(summary.movements)}</span>
                <span className="inv-figure-label">Ledger entries</span>
                <span className="inv-figure-cap">
                    {voided ? `${fmt(voided)} voided, excluded from stock` : 'none voided'}
                </span>
            </div>
        </section>
    );
}

// -- Empty-state helper ----------------------------------------------------

function EmptyState({ icon = 'box', title, children, action }) {
    return (
        <div className="inv-empty">
            <div className="inv-empty-icon">
                <Icon name={icon} />
            </div>
            <h3>{title}</h3>
            {children && <p className="muted">{children}</p>}
            {action}
        </div>
    );
}

// -- Stock matrix ----------------------------------------------------------

// Only stores (warehouses) are shown. Stock sitting at a business unit or
// lab is already slated for consumption there, so listing it next to the
// warehouse figures made the on-hand total read as more than could be
// dispatched. Site balances remain visible in Movement history and Stock-take.
//
// showRecorded (super admin only): every cell's tooltip carries when that
// balance last changed and by whom, and a trailing column shows the same for
// the material's most recent change at any store.
function StockView({ inventory, showRecorded = false, onGoto, initialLowOnly = false, initialQuery = '' }) {
    const { materials, locations, balances } = inventory;
    const activeMaterials = materials.filter((m) => m.active);
    const activeLocations = locations.filter((l) => l.active);
    const balMap = useBalanceMap(balances);
    const everStocked = useEverStockedSet(balances);
    const storeIds = useMemo(
        () => new Set(activeLocations.filter((l) => l.kind === 'store').map((l) => l.id)),
        [activeLocations]
    );
    const stores = useMemo(() => activeLocations.filter((l) => storeIds.has(l.id)), [activeLocations, storeIds]);
    const stamps = useMemo(() => {
        const cell = new Map();
        const row = new Map();
        for (const b of balances) {
            if (!b.last_recorded_at || !storeIds.has(b.location_id)) continue;
            const s = { at: b.last_recorded_at, who: b.last_recorded_by || null, where: b.location_name };
            cell.set(balanceKey(b.material_id, b.location_id), s);
            const cur = row.get(b.material_id);
            if (!cur || new Date(s.at) > new Date(cur.at)) row.set(b.material_id, s);
        }
        return { cell, row };
    }, [balances, storeIds]);
    const [query, setQuery] = useState(initialQuery);
    const [hideEmpty, setHideEmpty] = useState(false);
    // Same rule as the summary: stock across all stores under the reorder level.
    const [lowOnly, setLowOnly] = useState(initialLowOnly);

    // Row totals sum the stores only, so the Total column is what can
    // actually be dispatched.
    const totalFor = useCallback(
        (materialId) => stores.reduce((s, l) => s + (balMap.get(balanceKey(materialId, l.id)) || 0), 0),
        [stores, balMap]
    );

    const rows = useMemo(() => {
        const q = query.trim().toLowerCase();
        return activeMaterials.filter((m) => {
            if (q && !m.name.toLowerCase().includes(q)) return false;
            if (hideEmpty && totalFor(m.id) === 0) return false;
            if (lowOnly) {
                if (!(m.reorder_level > 0)) return false;
                if (totalFor(m.id) >= m.reorder_level) return false;
            }
            return true;
        });
    }, [activeMaterials, query, hideEmpty, totalFor, lowOnly]);

    if (!activeMaterials.length || !stores.length) {
        return (
            <EmptyState
                title="Nothing to show yet"
                action={
                    <button type="button" className="btn-primary" onClick={() => onGoto('catalog')}>
                        Go to Catalog
                    </button>
                }
            >
                Add materials and at least one store in the Catalog to start tracking stock.
            </EmptyState>
        );
    }

    const colTotal = (locId) => rows.reduce((s, m) => s + (balMap.get(balanceKey(m.id, locId)) || 0), 0);
    const grandTotal = stores.reduce((s, l) => s + colTotal(l.id), 0);

    return (
        <section className="inv-panel">
            <SectionHead
                title="Stock on hand"
                caption={`${fmt(rows.length)} of ${fmt(activeMaterials.length)} materials across ${fmt(stores.length)} store${stores.length === 1 ? '' : 's'} · stock already at business units and labs is not counted`}
            >
                <input
                    className="inv-search"
                    type="search"
                    placeholder="Filter materials…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                />
                <label className="inv-toggle">
                    <input
                        type="checkbox"
                        className="inv-toggle-input"
                        checked={hideEmpty}
                        onChange={(e) => setHideEmpty(e.target.checked)}
                    />
                    <span className="inv-toggle-track" aria-hidden="true">
                        <span className="inv-toggle-thumb" />
                    </span>
                    <span className="inv-toggle-label">Hide zero rows</span>
                </label>
                {lowOnly && (
                    <button type="button" className="chip chip-tool active" onClick={() => setLowOnly(false)}>
                        Below reorder only ✕
                    </button>
                )}
                <button type="button" className="chip chip-tool" onClick={() => onGoto('receive')}>
                    Receive
                </button>
                <button type="button" className="btn-primary btn-sm" onClick={() => onGoto('dispatch')}>
                    <Icon name="out" />
                    Dispatch
                </button>
            </SectionHead>

            <StockCards
                rows={rows}
                stores={stores}
                balMap={balMap}
                everStocked={everStocked}
                totalFor={totalFor}
                stamps={showRecorded ? stamps : null}
                query={query}
            />

            <div className="inv-table-wrap inv-stock-table">
                <table className="inv-matrix">
                    <thead>
                        <tr>
                            <th className="sticky-col">Material</th>
                            {stores.map((l) => (
                                <th key={l.id} className="num">
                                    <span className="inv-col-name">{l.name}</span>
                                    <span className="inv-col-kind">
                                        <span className={`inv-dot inv-dot-${kindDot(l.kind)}`} />
                                        {kindLabel(l.kind)}
                                    </span>
                                </th>
                            ))}
                            <th className="num inv-total-col">Total</th>
                            {showRecorded && <th className="inv-stock-rec">Last recorded</th>}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((m) => (
                            <tr key={m.id}>
                                <td className="sticky-col">
                                    <span className="inv-mat-name">{m.name}</span>
                                    <span className="inv-unit">{m.base_unit}</span>
                                </td>
                                {stores.map((l) => {
                                    const val = balMap.get(balanceKey(m.id, l.id)) || 0;
                                    const stocked = everStocked.has(balanceKey(m.id, l.id));
                                    const low = m.reorder_level > 0 && val < m.reorder_level;
                                    const st = showRecorded ? stamps.cell.get(balanceKey(m.id, l.id)) : null;
                                    const tip = [];
                                    if (low) tip.push(`Below reorder level (${fmt(m.reorder_level)})`);
                                    if (st) tip.push(`rec ${fmtRecorded(new Date(st.at))}${st.who ? ` · ${st.who}` : ''}`);
                                    return (
                                        <td
                                            key={l.id}
                                            className={`num${val === 0 ? ' inv-zero' : ''}${low ? ' inv-low' : ''}`}
                                            title={tip.length ? tip.join('\n') : undefined}
                                        >
                                            {val > 0 ? fmt(val) : stocked ? '0' : '-'}
                                        </td>
                                    );
                                })}
                                <td className="num inv-total-col">{fmt(totalFor(m.id))}</td>
                                {showRecorded && (() => {
                                    const st = stamps.row.get(m.id);
                                    return (
                                        <td className="inv-stock-rec" title={st ? 'When this material\'s store stock last changed, and by whom' : undefined}>
                                            {st ? (
                                                <>
                                                    <span className="inv-stock-rec-at">{fmtRecorded(new Date(st.at))}</span>
                                                    <span className="inv-stock-rec-by">
                                                        {st.who || '—'}{st.where ? ` · ${st.where}` : ''}
                                                    </span>
                                                </>
                                            ) : (
                                                <span className="inv-dash">·</span>
                                            )}
                                        </td>
                                    );
                                })()}
                            </tr>
                        ))}
                        {!rows.length && (
                            <tr>
                                <td colSpan={stores.length + (showRecorded ? 3 : 2)} className="muted inv-nomatch">
                                    No materials match “{query}”.
                                </td>
                            </tr>
                        )}
                    </tbody>
                    {rows.length > 0 && (
                        <tfoot>
                            <tr>
                                <td className="sticky-col">Total</td>
                                {stores.map((l) => {
                                    const t = colTotal(l.id);
                                    return (
                                        <td key={l.id} className="num">
                                            {fmt(t)}
                                        </td>
                                    );
                                })}
                                <td className="num inv-total-col">{fmt(grandTotal)}</td>
                                {showRecorded && <td className="inv-stock-rec" />}
                            </tr>
                        </tfoot>
                    )}
                </table>
            </div>
        </section>
    );
}

// Phone layout of the stock matrix (CSS shows it at <=640px instead of the
// table): one card per material with its store total and per-store figures.
function StockCards({ rows, stores, balMap, everStocked, totalFor, stamps, query }) {
    return (
        <ul className="inv-stock-cards" aria-label="Stock by material">
            {rows.map((m) => {
                const total = totalFor(m.id);
                const low = stores.some(
                    (s) => m.reorder_level > 0 && (balMap.get(balanceKey(m.id, s.id)) || 0) < m.reorder_level
                );
                const st = stamps ? stamps.row.get(m.id) : null;
                return (
                    <li key={m.id} className="inv-stock-card">
                        <div className="inv-stock-card-head">
                            <span className="inv-stock-card-name">
                                <span className="inv-mat-name">{m.name}</span>
                                <span className="inv-unit">{m.base_unit}</span>
                            </span>
                            <span className="inv-stock-card-total">
                                {fmt(total)}
                                <span className="inv-stock-card-cap">total</span>
                            </span>
                        </div>
                        {low && <span className="inv-stock-card-low">Below reorder level ({fmt(m.reorder_level)})</span>}
                        <dl className="inv-stock-card-stores">
                            {stores.map((s) => {
                                const v = balMap.get(balanceKey(m.id, s.id)) || 0;
                                const stocked = everStocked.has(balanceKey(m.id, s.id));
                                return (
                                    <div key={s.id} className={v === 0 ? 'is-zero' : undefined}>
                                        <dt>{s.name}</dt>
                                        <dd>{v > 0 ? fmt(v) : stocked ? '0' : '-'}</dd>
                                    </div>
                                );
                            })}
                        </dl>
                        {st && (
                            <p className="inv-stock-card-rec">
                                rec {fmtRecorded(new Date(st.at))}
                                {st.who ? ` · ${st.who}` : ''}
                                {st.where ? ` · ${st.where}` : ''}
                            </p>
                        )}
                    </li>
                );
            })}
            {!rows.length && <li className="muted inv-nomatch">No materials match “{query}”.</li>}
        </ul>
    );
}

// -- Order helpers (shared by Receive & Dispatch) --------------------------

let _lineSeq = 0;
function makeLine(extra = {}) {
    _lineSeq += 1;
    return { key: `ln-${_lineSeq}`, materialId: '', packSize: '', packQty: '', photoUrl: '', uploading: false, ...extra };
}

// Unsaved Receive / Dispatch entries are kept on the device, so a reload (an
// Android camera handoff often kills the page) or a PWA relaunch resumes the
// form. Drafts expire after a day; a successful save clears them.
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

function useFormDraft(key, { snapshot, isDirty, restore, enabled = true }) {
    const [restoredAt, setRestoredAt] = useState(null);
    // A draft planned elsewhere (the Tracer) says where it came from.
    const [source, setSource] = useState(null);
    const restoreRef = useRef(restore);
    restoreRef.current = restore;
    // True from restoring a draft until the restored values reach the form;
    // until then the form still looks empty and must not overwrite the draft.
    const restoringRef = useRef(false);

    useEffect(() => {
        if (!enabled) return;
        try {
            const d = JSON.parse(localStorage.getItem(key) || 'null');
            if (d && d.at && Date.now() - d.at < DRAFT_TTL_MS && d.data) {
                restoringRef.current = true;
                restoreRef.current(d.data);
                setRestoredAt(new Date(d.at));
                setSource(d.data.source || null);
            } else if (d) {
                localStorage.removeItem(key);
            }
        } catch {
            /* unreadable draft: ignore */
        }
    }, [key, enabled]);

    const json = JSON.stringify(snapshot);
    useEffect(() => {
        if (!enabled) return;
        if (restoringRef.current) {
            if (!isDirty) return;
            restoringRef.current = false;
        }
        try {
            if (isDirty) localStorage.setItem(key, JSON.stringify({ at: Date.now(), data: JSON.parse(json) }));
            else {
                localStorage.removeItem(key);
                setRestoredAt(null);
                setSource(null);
            }
        } catch {
            /* storage full or blocked */
        }
    }, [key, json, isDirty, enabled]);

    return { restoredAt, source };
}

function DraftNote({ restoredAt, source, onDiscard }) {
    if (!restoredAt) return null;
    if (source) {
        return (
            <p className="inv-draft-note" role="status">
                Filled from the Tracer: <strong>{source.unit}</strong> · {source.window}. Quantities are that demand,
                rounded up to whole packs
                {source.mixed && source.mixed.length
                    ? `; ${source.mixed.join(', ')} stand in for vacuum and non-vacuum, so check those lines`
                    : ''}
                . Nothing is recorded until you press Record dispatch.{' '}
                <button type="button" className="inv-linkbtn" onClick={onDiscard}>
                    Discard it
                </button>
            </p>
        );
    }
    return (
        <p className="inv-draft-note" role="status">
            Restored your unsaved entry from{' '}
            {restoredAt.toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}.{' '}
            <button type="button" className="inv-linkbtn" onClick={onDiscard}>
                Discard it
            </button>
        </p>
    );
}

const draftLines = (lines) =>
    lines.map(({ materialId, packSize, packQty, photoUrl }) => ({ materialId, packSize, packQty, photoUrl }));
const linesDirty = (lines) => lines.some((l) => l.materialId || l.packQty);

// A running list of material lines for an order, with add/remove/patch helpers.
function useOrderLines() {
    const [lines, setLines] = useState(() => [makeLine()]);
    // Replace every line at once — used to pre-fill Receive from a purchase order.
    const replaceLines = useCallback((next) => {
        setLines(next.length ? next.map((l) => makeLine(l)) : [makeLine()]);
    }, []);
    const addLine = useCallback(() => setLines((ls) => [...ls, makeLine()]), []);
    const removeLine = useCallback(
        (key) => setLines((ls) => (ls.length > 1 ? ls.filter((l) => l.key !== key) : ls)),
        []
    );
    const updateLine = useCallback(
        (key, patch) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l))),
        []
    );
    const resetLines = useCallback(() => setLines([makeLine()]), []);
    return { lines, addLine, removeLine, updateLine, resetLines, replaceLines };
}

// Per-line proof photo: tap to pick or capture, shows a thumbnail once uploaded.
function LinePhoto({ url, uploading, onPick, onClear }) {
    const inputRef = useRef(null);
    return (
        <div className="inv-line-photo">
            <input
                ref={inputRef}
                type="file"
                accept="image/*"
                capture="environment"
                hidden
                onChange={(e) => {
                    const f = e.target.files && e.target.files[0];
                    if (f) onPick(f);
                    e.target.value = '';
                }}
            />
            {url ? (
                <span className="inv-line-thumb">
                    <a href={apiUrl(url)} target="_blank" rel="noreferrer">
                        <img src={apiUrl(url)} alt="proof" />
                    </a>
                    <button type="button" className="inv-line-thumb-x" onClick={onClear} aria-label="Remove photo">×</button>
                </span>
            ) : (
                <button
                    type="button"
                    className="chip chip-tool inv-line-photo-btn"
                    onClick={() => inputRef.current && inputRef.current.click()}
                    disabled={uploading}
                >
                    {uploading ? 'Uploading…' : '+ Photo'}
                </button>
            )}
        </div>
    );
}

// Undo from the save toast voids each row one request at a time, which the
// write rate limit (30/min) caps; anything larger is corrected in the Ledger.
const UNDO_MAX_ROWS = 10;

// Ctrl/Cmd+Enter records the form from any field, so a keyboard user never
// has to reach for the docket button.
function submitOnCtrlEnter(e) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        e.currentTarget.requestSubmit();
    }
}

// Materials picked recently on this device lead the material picker, so the
// repeat dispatch ("same five things to KARNAL") is a tap, not a scroll.
const LS_RECENT_MATERIALS = 'stellar-matter.inventory.recentMaterials';
const RECENT_MATERIALS_MAX = 5;

function readRecentMaterials() {
    try {
        const v = JSON.parse(localStorage.getItem(LS_RECENT_MATERIALS) || '[]');
        return Array.isArray(v) ? v.map(String) : [];
    } catch {
        return [];
    }
}

function rememberMaterial(id) {
    if (!id) return;
    try {
        const next = [id, ...readRecentMaterials().filter((x) => x !== id)].slice(0, RECENT_MATERIALS_MAX);
        localStorage.setItem(LS_RECENT_MATERIALS, JSON.stringify(next));
    } catch {
        /* storage blocked: no recents */
    }
}

// Keyboard for the comboboxes: ↑/↓ move through the visible options, Enter
// picks the highlighted one (the first match by default), Escape closes.
function useComboKeys(options, onPick, onClose) {
    const [active, setActive] = useState(0);
    useEffect(() => {
        setActive(0);
    }, [options.length]);
    function onKeyDown(e) {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((i) => Math.min(i + 1, Math.max(options.length - 1, 0)));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (options[active]) onPick(options[active]);
        } else if (e.key === 'Escape') {
            onClose();
        }
    }
    return { active, setActive, onKeyDown };
}

// A searchable material picker: recents first, then (when a vendor is chosen)
// the materials it supplies, then everything else. Replaces a 55-item <select>.
function MaterialSelect({ value, onChange, materials, vendor }) {
    const rootRef = useRef(null);
    const inputRef = useRef(null);
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const selected = materials.find((m) => m.id === value) || null;
    const q = query.trim().toLowerCase();

    const groups = useMemo(() => {
        if (!open) return [];
        const match = (m) => !q || m.name.toLowerCase().includes(q);
        const byId = new Map(materials.map((m) => [m.id, m]));
        const used = new Set();
        const take = (list) => {
            const out = list.filter((m) => m && match(m) && !used.has(m.id));
            out.forEach((m) => used.add(m.id));
            return out;
        };
        const out = [];
        const recent = take(readRecentMaterials().map((id) => byId.get(id)));
        if (recent.length) out.push({ label: 'Recently used', items: recent });
        if (vendor) {
            const ids = new Set(vendor.material_ids || []);
            const supplied = take(materials.filter((m) => ids.has(m.id)));
            if (supplied.length) out.push({ label: `Supplied by ${vendor.name}`, items: supplied });
        }
        const rest = take(materials);
        if (rest.length) out.push({ label: out.length ? 'All materials' : null, items: rest });
        return out;
    }, [open, q, materials, vendor]);
    const flat = groups.flatMap((g) => g.items);

    function close() {
        setOpen(false);
        setQuery('');
    }
    function pick(m) {
        rememberMaterial(m.id);
        onChange(m.id);
        close();
    }
    const keys = useComboKeys(flat, pick, close);

    useEffect(() => {
        if (!open) return undefined;
        function onDoc(e) {
            if (rootRef.current && !rootRef.current.contains(e.target)) close();
        }
        document.addEventListener('mousedown', onDoc);
        return () => document.removeEventListener('mousedown', onDoc);
    }, [open]);

    let idx = -1;
    return (
        <div className={`inv-combo inv-mat-combo${open ? ' is-open' : ''}`} ref={rootRef}>
            {open ? (
                <input
                    ref={inputRef}
                    className="inv-combo-input"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={keys.onKeyDown}
                    placeholder={selected ? selected.name : 'Type to search…'}
                    aria-autocomplete="list"
                    aria-expanded="true"
                    role="combobox"
                    autoComplete="off"
                    autoFocus
                />
            ) : (
                <button
                    type="button"
                    className={`inv-combo-trigger${value ? '' : ' is-placeholder'}`}
                    onClick={() => setOpen(true)}
                    onKeyDown={(e) => {
                        if (e.key === 'ArrowDown' || (e.key.length === 1 && /\S/.test(e.key))) {
                            e.preventDefault();
                            setOpen(true);
                            if (e.key.length === 1) setQuery(e.key);
                        }
                    }}
                    aria-haspopup="listbox"
                    aria-expanded="false"
                >
                    {selected ? selected.name : '— select material —'}
                </button>
            )}
            <input
                className="inv-combo-required"
                tabIndex={-1}
                value={value || ''}
                onChange={() => {}}
                required
                aria-hidden="true"
            />
            {open && (
                <div className="inv-combo-menu" role="listbox">
                    {groups.map((g) => (
                        <div key={g.label || '_all'} className="inv-combo-group">
                            {g.label && <div className="inv-combo-group-label">{g.label}</div>}
                            {g.items.map((m) => {
                                idx += 1;
                                const i = idx;
                                return (
                                    <button
                                        key={m.id}
                                        type="button"
                                        className={`inv-combo-option${m.id === value ? ' is-active' : ''}${i === keys.active ? ' is-hl' : ''}`}
                                        role="option"
                                        aria-selected={m.id === value}
                                        onMouseEnter={() => keys.setActive(i)}
                                        onClick={() => pick(m)}
                                    >
                                        <span>{m.name}</span>
                                        <span className="inv-combo-kind">{m.base_unit}</span>
                                    </button>
                                );
                            })}
                        </div>
                    ))}
                    {flat.length === 0 && <div className="inv-combo-empty">No materials match</div>}
                </div>
            )}
        </div>
    );
}

// A number input with a custom, theme-matched up/down stepper. The native
// spinner is hidden in CSS; these buttons clamp to `min` and don't steal focus.
function StepInput({ value, onChange, min = 1, ariaLabel }) {
    const step = (delta) => {
        const cur = value === '' || value == null ? min - 1 : Number(value);
        const base = Number.isFinite(cur) ? cur : min - 1;
        onChange(String(Math.max(min, base + delta)));
    };
    return (
        <span className="inv-step">
            <input
                type="number"
                min={min}
                value={value}
                onChange={(e) => onChange(e.target.value)}
                aria-label={ariaLabel}
            />
            <span className="inv-step-btns" aria-hidden="true">
                <button type="button" tabIndex={-1} className="inv-step-up" onClick={() => step(1)} aria-label="Increase" />
                <button type="button" tabIndex={-1} className="inv-step-down" onClick={() => step(-1)} aria-label="Decrease" />
            </span>
        </span>
    );
}

// -- Receive ---------------------------------------------------------------

// -- Docket + location defaults (shared by Receive and Dispatch) --------------

const LS_RECEIVE_DEST = 'inv.receive.destination';
const LS_DISPATCH_FROM = 'inv.dispatch.source';

function recallLocation(key) {
    try {
        return localStorage.getItem(key) || '';
    } catch {
        return '';
    }
}

function rememberLocation(key, id) {
    try {
        if (id) localStorage.setItem(key, id);
    } catch {
        /* storage unavailable — nothing to remember */
    }
}

/**
 * The store to pre-select: the one used last time, else the one holding the
 * most stock. Alphabetical-first put a satellite office ahead of the central
 * warehouse on every form.
 */
function pickDefaultStore(stores, balMap, materials, key) {
    if (!stores.length) return '';
    const remembered = recallLocation(key);
    if (remembered && stores.some((s) => s.id === remembered)) return remembered;
    let best = stores[0];
    let bestTotal = -Infinity;
    for (const s of stores) {
        // Positive on-hand only: a store that has been overdrawn into large
        // negatives is not "holding the most stock", whatever its magnitude.
        const total = materials.reduce((sum, m) => sum + Math.max(0, balMap.get(balanceKey(m.id, s.id)) || 0), 0);
        if (total > bestTotal) {
            bestTotal = total;
            best = s;
        }
    }
    return best.id;
}

/** `YYYY-MM-DD` from a date input → the viewer's own date format. */
function fmtDateInput(dateStr) {
    if (!dateStr) return '—';
    const d = new Date(`${dateStr}T12:00:00`);
    if (Number.isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
}

const DOCKET_LINE_CAP = 8;

/**
 * The receipt / dispatch docket: what is about to be written to the ledger.
 * Lists the actual lines rather than just counting them, keeps the big
 * number quiet until there is something to record, and on phones repeats
 * the action in a bar that stays reachable while the form scrolls.
 */
function MovementDocket({ formId, heading, sign, total, ready, facts, lines, warn, note, err, disabled, label, review, unitLabel = 'units' }) {
    const ref = useRef(null);
    useEffect(() => {
        if ((err || review) && ref.current) ref.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, [err, review]);

    const shown = lines.slice(0, DOCKET_LINE_CAP);
    const hidden = lines.length - shown.length;
    const bigClass = `inv-docket-big${ready ? '' : ' is-empty'}`;

    // Sheets, vials and envelopes don't add up: one unit shows its total, a
    // mix shows how many materials plus a total per unit underneath.
    const perUnit = new Map();
    for (const l of lines) if (l.unit) perUnit.set(l.unit, (perUnit.get(l.unit) || 0) + Math.abs(Number(l.qty) || 0));
    const mixed = unitLabel === 'units' && perUnit.size > 1;
    const bigNum = mixed ? lines.length : total;
    const bigLabel = mixed
        ? `material${lines.length === 1 ? '' : 's'}`
        : unitLabel === 'units' && perUnit.size === 1
          ? [...perUnit.keys()][0]
          : unitLabel;
    const bigSign = mixed ? '' : sign;

    return (
        <aside className={`inv-docket${warn ? ' is-warn' : ''}`} ref={ref}>
            <p className="inv-docket-head">{heading}</p>
            <div className={bigClass}>
                {bigSign}
                {fmt(bigNum)}
                <span className="inv-docket-unit">{bigLabel}</span>
            </div>
            {mixed && (
                <p className="inv-docket-units">
                    {[...perUnit.entries()]
                        .sort((a, b) => b[1] - a[1])
                        .map(([u, q]) => `${sign}${fmt(q)} ${u}`)
                        .join(' · ')}
                </p>
            )}
            <dl className="inv-docket-dl">
                {facts.map(([dt, dd, cls]) => (
                    <div key={dt}>
                        <dt>{dt}</dt>
                        <dd className={cls || undefined}>{dd}</dd>
                    </div>
                ))}
            </dl>
            {lines.length > 0 ? (
                <ul className="inv-docket-lines">
                    {shown.map((l) => (
                        <li key={l.key} className={l.warn ? 'is-warn' : ''}>
                            <span className="inv-docket-line-name">{l.name}</span>
                            <span className="inv-docket-line-qty">
                                {fmt(l.qty)}
                                {l.unit && <span className="inv-unit">{l.unit}</span>}
                            </span>
                        </li>
                    ))}
                    {hidden > 0 && <li className="inv-docket-more">+ {fmt(hidden)} more</li>}
                </ul>
            ) : (
                <p className="inv-docket-empty">Nothing added yet — pick a material and a pack count below.</p>
            )}
            {note && <p className="inv-docket-note">{note}</p>}
            {err && <p className="login-err inv-docket-err">{err}</p>}
            {/* A second, explicit step for writes that fan out (e.g. every BU):
                the submit buttons become the confirm, with a way back. */}
            {review && (
                <div className="inv-docket-review" role="alert">
                    <p className="inv-docket-review-title">{review.title}</p>
                    {review.body}
                </div>
            )}
            <div className="inv-docket-actions">
                <button type="submit" form={formId} className="btn-primary" disabled={disabled}>
                    {review ? review.confirmLabel : label}
                </button>
                {review && (
                    <button type="button" className="chip chip-tool" onClick={review.onCancel}>
                        Back
                    </button>
                )}
            </div>
            <div className="inv-docket-bar" aria-hidden={ready ? undefined : 'true'}>
                <span className="inv-docket-bar-total">
                    {bigSign}
                    {fmt(bigNum)} <span className="inv-unit">{bigLabel}</span>
                </span>
                {review && (
                    <button type="button" className="chip chip-tool" onClick={review.onCancel}>
                        Back
                    </button>
                )}
                <button type="submit" form={formId} className="btn-primary" disabled={disabled}>
                    {review ? review.confirmLabel : label}
                </button>
            </div>
        </aside>
    );
}

// -- Purchase orders -------------------------------------------------------

const ORDER_FILTERS = [
    { id: 'open', label: 'Open', status: 'placed' },
    { id: 'received', label: 'Received', status: 'received' },
    { id: 'cancelled', label: 'Cancelled', status: 'cancelled' },
    { id: 'all', label: 'All', status: null }
];

/** Whole days from today to a YYYY-MM-DD date, in the viewer's calendar. */
function daysUntil(dateStr) {
    if (!dateStr) return null;
    const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
    if (!y || !m || !d) return null;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((new Date(y, m - 1, d) - today) / 86400000);
}

function dueLabel(order) {
    if (order.status !== 'placed') return null;
    const n = daysUntil(order.expected_on);
    if (n == null) return null;
    if (n < 0) return { text: `${fmt(-n)} day${n === -1 ? '' : 's'} overdue`, tone: 'danger' };
    if (n === 0) return { text: 'due today', tone: 'warning' };
    if (n <= 3) return { text: `due in ${n} day${n === 1 ? '' : 's'}`, tone: 'warning' };
    return { text: `due in ${fmt(n)} days`, tone: null };
}

function orderUnits(order) {
    return (order.lines || []).reduce((s, l) => s + (Number(l.qty_base) || 0), 0);
}

/** Units still to come on a line; an order from before part receipts has none received. */
function linePending(line) {
    return line.pending_base != null ? Number(line.pending_base) || 0 : Number(line.qty_base) || 0;
}

function orderPending(order) {
    return (order.lines || []).reduce((s, l) => s + linePending(l), 0);
}

/** Open, with some of it already in stock. */
function isPartReceived(order) {
    return order.status === 'placed' && Number(order.received_base) > 0;
}

/** PDF picker as a chip; hidden native input. */
function PiPicker({ name, uploading, onPick, onClear, compact }) {
    const inputRef = useRef(null);
    return (
        <span className="inv-pi">
            <input
                ref={inputRef}
                type="file"
                accept="application/pdf,.pdf"
                hidden
                onChange={(e) => {
                    const f = e.target.files && e.target.files[0];
                    if (f) onPick(f);
                    e.target.value = '';
                }}
            />
            <button
                type="button"
                className="chip chip-tool"
                onClick={() => inputRef.current && inputRef.current.click()}
                disabled={uploading}
            >
                <Icon name="file" />
                {uploading ? 'Uploading…' : name ? (compact ? 'Replace PI' : 'Replace') : compact ? 'Attach PI' : 'Attach PI (PDF)'}
            </button>
            {name && !compact && (
                <span className="inv-pi-name" title={name}>
                    {name}
                    {onClear && (
                        <button type="button" className="inv-line-remove" onClick={onClear} aria-label="Remove PI">
                            ×
                        </button>
                    )}
                </span>
            )}
        </span>
    );
}

function OrderForm({ inventory, onDone }) {
    const { materials, vendors, locations, createOrder, createLocation, uploadDocument, reload } = inventory;
    const activeMaterials = materials.filter((m) => m.active);
    const activeVendors = (vendors || []).filter((v) => v.active);
    const activeLocations = locations.filter((l) => l.active);
    const stores = activeLocations.filter((l) => l.kind === 'store');
    const matById = useMemo(() => new Map(activeMaterials.map((m) => [m.id, m])), [activeMaterials]);

    const [vendorId, setVendorId] = useState('');
    const [reference, setReference] = useState('');
    const [orderedOn, setOrderedOn] = useState(todayDateInput);
    const [expectedOn, setExpectedOn] = useState('');
    const [direct, setDirect] = useState(false);
    const [destinationId, setDestinationId] = useState('');
    const [note, setNote] = useState('');
    const [pi, setPi] = useState(/** @type {{ url: string, name: string } | null} */ (null));
    const [piUploading, setPiUploading] = useState(false);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    const { lines, addLine, removeLine, updateLine } = useOrderLines();

    const vendor = activeVendors.find((v) => v.id === vendorId) || null;
    const destination = activeLocations.find((l) => l.id === destinationId) || null;

    // Direct dispatch means a business unit or lab; otherwise a store. Switching
    // the toggle clears a destination of the wrong kind rather than keeping it.
    const destGroups = useMemo(() => {
        const bus = activeLocations.filter((l) => l.kind === 'business_unit' || l.kind === 'lab');
        return direct
            ? [{ label: 'Business units & labs', items: bus }]
            : [
                  { label: 'Stores & warehouses', items: stores },
                  { label: 'Business units & labs', items: bus }
              ];
    }, [activeLocations, stores, direct]);
    useEffect(() => {
        if (direct && destination && destination.kind === 'store') setDestinationId('');
    }, [direct, destination]);

    function onPickMaterial(key, materialId) {
        const m = matById.get(materialId);
        updateLine(key, { materialId, packSize: m ? String(m.default_pack_size || 1) : '' });
    }

    async function onPickPi(file) {
        setPiUploading(true);
        setErr(null);
        try {
            const doc = await uploadDocument(file);
            setPi({ url: doc.url, name: doc.name || file.name });
        } catch (e) {
            setErr(`PI upload failed: ${e.message || e}`);
        } finally {
            setPiUploading(false);
        }
    }

    const validLines = lines.filter((l) => l.materialId && Number(l.packQty) > 0);
    const totalUnits = validLines.reduce((s, l) => s + (Number(l.packSize) || 0) * (Number(l.packQty) || 0), 0);

    async function onSubmit(e) {
        e.preventDefault();
        setErr(null);
        if (!vendorId) return setErr('Pick the vendor the order was placed with.');
        if (!validLines.length) return setErr('Add at least one material with a pack count.');
        setBusy(true);
        try {
            const r = await createOrder({
                vendor_id: vendorId,
                reference: reference || undefined,
                ordered_on: orderedOn || undefined,
                expected_on: expectedOn || undefined,
                direct_dispatch: direct,
                destination_location_id: destinationId || undefined,
                note: note || undefined,
                pi_path: pi ? pi.url : undefined,
                pi_name: pi ? pi.name : undefined,
                lines: validLines.map((l) => ({
                    material_id: l.materialId,
                    pack_size: Number(l.packSize) || 1,
                    pack_qty: Number(l.packQty)
                }))
            });
            const o = r.order;
            onDone(
                `Logged order${o.reference ? ` ${o.reference}` : ''} with ${o.vendor_name} — ${fmt(orderUnits(o))} units across ${fmt(o.lines.length)} material${o.lines.length === 1 ? '' : 's'}.`
            );
        } catch (e2) {
            setErr(String(e2.message || e2));
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className="inv-form-layout inv-order-form-layout">
            <section className="inv-panel">
                <form id="inv-order-form" className="inv-order-form" onSubmit={onSubmit} onKeyDown={submitOnCtrlEnter}>
                    <FormStep n="01" title="Vendor & delivery" hint="Applies to every line below">
                        <label className="inv-field">
                            <span>Vendor</span>
                            <select value={vendorId} onChange={(e) => setVendorId(e.target.value)} required autoFocus>
                                <option value="">— select —</option>
                                {activeVendors.map((v) => (
                                    <option key={v.id} value={v.id}>{v.name}</option>
                                ))}
                            </select>
                        </label>
                        <label className="inv-field">
                            <span>PO / reference</span>
                            <input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Optional" />
                        </label>
                        <label className="inv-field">
                            <span>Ordered on</span>
                            <input type="date" value={orderedOn} onChange={(e) => setOrderedOn(e.target.value)} required />
                        </label>
                        <label className="inv-field">
                            <span>Expected delivery</span>
                            <input
                                type="date"
                                value={expectedOn}
                                min={orderedOn || undefined}
                                onChange={(e) => setExpectedOn(e.target.value)}
                            />
                        </label>
                        <div className="inv-field">
                            <span>Delivery</span>
                            <label className="inv-toggle inv-toggle-field">
                                <input
                                    type="checkbox"
                                    className="inv-toggle-input"
                                    checked={direct}
                                    onChange={(e) => setDirect(e.target.checked)}
                                />
                                <span className="inv-toggle-track" aria-hidden="true">
                                    <span className="inv-toggle-thumb" />
                                </span>
                                <span className="inv-toggle-label">Vendor ships direct to a business unit</span>
                            </label>
                        </div>
                        <label className="inv-field">
                            <span>{direct ? 'Deliver to (business unit)' : 'Deliver to'}</span>
                            <LocationCombobox
                                value={destinationId}
                                onChange={setDestinationId}
                                locations={activeLocations.filter((l) => (direct ? l.kind !== 'store' : true))}
                                groups={destGroups}
                                placeholder="— not decided yet —"
                                defaultKind={direct ? 'business_unit' : 'store'}
                                createLocation={createLocation}
                                reload={reload}
                            />
                        </label>
                        <label className="inv-field inv-field-wide">
                            <span>Note</span>
                            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />
                        </label>
                        <div className="inv-field inv-field-wide">
                            <span>Proforma invoice</span>
                            <PiPicker name={pi ? pi.name : ''} uploading={piUploading} onPick={onPickPi} onClear={() => setPi(null)} />
                        </div>
                    </FormStep>

                    <div className="inv-order-lines">
                        <div className="inv-order-lines-head">
                            <span className="inv-fs-n">02</span>
                            <div className="inv-fs-titles">
                                <span className="inv-fs-title">Materials ordered</span>
                                <span className="inv-fs-hint">Pack size defaults from the catalog — override to match the quotation</span>
                            </div>
                        </div>
                        <div className="inv-line-table-wrap">
                            <table className="inv-line-table">
                                <thead>
                                    <tr>
                                        <th className="inv-lt-mat">Material</th>
                                        <th className="inv-lt-num">Pack size</th>
                                        <th className="inv-lt-num">Packs</th>
                                        <th className="inv-lt-num">= Units</th>
                                        <th aria-label="Remove" />
                                    </tr>
                                </thead>
                                <tbody>
                                    {lines.map((l) => {
                                        const lineTotal = (Number(l.packSize) || 0) * (Number(l.packQty) || 0);
                                        const m = matById.get(l.materialId);
                                        const unit = m ? m.base_unit : '';
                                        return (
                                            <tr key={l.key}>
                                                <td className="inv-lt-mat" data-label="Material">
                                                    <MaterialSelect
                                                        value={l.materialId}
                                                        onChange={(v) => onPickMaterial(l.key, v)}
                                                        materials={activeMaterials}
                                                        vendor={vendor}
                                                    />
                                                </td>
                                                <td className="inv-lt-num" data-label="Pack size">
                                                    <StepInput value={l.packSize} onChange={(v) => updateLine(l.key, { packSize: v })} ariaLabel="Pack size" />
                                                </td>
                                                <td className="inv-lt-num" data-label="Packs">
                                                    <StepInput value={l.packQty} onChange={(v) => updateLine(l.key, { packQty: v })} ariaLabel="Number of packs" />
                                                </td>
                                                <td className="inv-lt-num inv-lt-total" data-label="= Units">
                                                    {lineTotal > 0 ? `${fmt(lineTotal)}${unit ? ` ${unit}` : ''}` : '—'}
                                                </td>
                                                <td className="inv-lt-x" data-label="">
                                                    <button
                                                        type="button"
                                                        className="inv-line-remove"
                                                        onClick={() => removeLine(l.key)}
                                                        disabled={lines.length === 1}
                                                        aria-label="Remove line"
                                                    >
                                                        ×
                                                    </button>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                        <button type="button" className="inv-line-add" onClick={addLine}>
                            + Add material
                        </button>
                    </div>
                </form>
            </section>

            <MovementDocket
                formId="inv-order-form"
                heading="Order docket"
                sign=""
                total={totalUnits}
                ready={validLines.length > 0}
                facts={[
                    ['Vendor', vendor ? vendor.name : '—', vendor ? 'inv-docket-strong' : undefined],
                    ['Ordered', fmtDateInput(orderedOn)],
                    ['Expected', expectedOn ? fmtDateInput(expectedOn) : 'not set'],
                    ['Deliver to', destination ? `${destination.name}${direct ? ' · direct' : ''}` : direct ? 'direct · not decided' : 'not decided'],
                    ['PI', pi ? 'attached' : 'none']
                ]}
                lines={validLines.map((l) => {
                    const m = matById.get(l.materialId);
                    return {
                        key: l.key,
                        name: m ? m.name : '—',
                        qty: (Number(l.packSize) || 0) * (Number(l.packQty) || 0),
                        unit: m ? m.base_unit : ''
                    };
                })}
                err={err}
                disabled={busy || piUploading || !validLines.length || !vendorId}
                label={busy ? 'Logging…' : piUploading ? 'Uploading PI…' : 'Log order'}
            />
        </div>
    );
}

// showRecorded (super admin only): under the ordered-on date, also print when
// the order was actually keyed in and by whom.
function OrdersView({ inventory, canMove, showRecorded = false, onDone, onGoto }) {
    const { fetchOrders, updateOrder, uploadDocument } = inventory;
    const [orders, setOrders] = useState([]);
    const [loading, setLoading] = useState(true);
    const [err, setErr] = useState(null);
    const [filter, setFilter] = useState('open');
    const [mode, setMode] = useState(null); // null | 'new'
    const [piBusyId, setPiBusyId] = useState(null);

    const load = useCallback(async () => {
        setLoading(true);
        setErr(null);
        try {
            const f = ORDER_FILTERS.find((x) => x.id === filter) || ORDER_FILTERS[0];
            const j = await fetchOrders(f.status ? { status: f.status } : {});
            setOrders(j.orders || []);
        } catch (e) {
            setErr(String(e.message || e));
        } finally {
            setLoading(false);
        }
    }, [fetchOrders, filter]);

    useEffect(() => {
        load();
    }, [load]);

    // Cancelling asks inside the row instead of a browser confirm box.
    const [confirmCancelId, setConfirmCancelId] = useState(null);
    async function setStatus(o, status) {
        const verb = status === 'cancelled' ? 'Cancel' : status === 'placed' ? 'Reopen' : 'Close';
        setConfirmCancelId(null);
        try {
            await updateOrder(o.id, { status });
            onDone(`${verb === 'Cancel' ? 'Cancelled' : verb === 'Reopen' ? 'Reopened' : 'Closed'} order${o.reference ? ` ${o.reference}` : ''}.`);
            load();
        } catch (e) {
            onDone(String(e.message || e));
        }
    }

    async function attachPi(o, file) {
        setPiBusyId(o.id);
        try {
            const doc = await uploadDocument(file);
            await updateOrder(o.id, { pi_path: doc.url, pi_name: doc.name || file.name });
            onDone(`Attached PI to order${o.reference ? ` ${o.reference}` : ''}.`);
            load();
        } catch (e) {
            onDone(String(e.message || e));
        } finally {
            setPiBusyId(null);
        }
    }

    const openCount = orders.filter((o) => o.status === 'placed').length;
    // One lime Receive: the most overdue open order. The rest stay quiet.
    const leadOrderId = (() => {
        const late = orders.filter((o) => o.status === 'placed' && (dueLabel(o) || {}).tone === 'danger');
        late.sort((a, b) => String(a.expected_on || '').localeCompare(String(b.expected_on || '')));
        return late.length ? late[0].id : null;
    })();
    const overdue = orders.filter((o) => {
        const d = dueLabel(o);
        return d && d.tone === 'danger';
    }).length;
    const caption = loading
        ? 'Loading…'
        : filter === 'open'
          ? `${fmt(orders.length)} open${overdue ? ` · ${fmt(overdue)} overdue` : ''}`
          : `${fmt(orders.length)} ${filter === 'all' ? 'orders' : filter}${filter === 'all' && openCount ? ` · ${fmt(openCount)} open` : ''}`;

    return (
        <section className="inv-panel">
            <SectionHead title="Purchase orders" caption={mode === 'new' ? 'New order' : caption}>
                {canMove && mode == null && (
                    <button type="button" className="btn-primary btn-sm" onClick={() => setMode('new')}>
                        <Icon name="clip" />
                        Log order
                    </button>
                )}
                {canMove && mode === 'new' && (
                    <button type="button" className="chip chip-tool" onClick={() => setMode(null)}>
                        Cancel
                    </button>
                )}
            </SectionHead>
            {mode == null && (
                <div className="inv-orders-filters chip-tool-group" role="group" aria-label="Filter orders">
                    {ORDER_FILTERS.map((f) => (
                        <button
                            key={f.id}
                            type="button"
                            className="chip chip-tool"
                            aria-pressed={filter === f.id ? 'true' : 'false'}
                            onClick={() => setFilter(f.id)}
                        >
                            {f.label}
                        </button>
                    ))}
                </div>
            )}

            {canMove && mode === 'new' && (
                <OrderForm
                    inventory={inventory}
                    onDone={(msg) => {
                        onDone(msg);
                        setMode(null);
                        load();
                    }}
                />
            )}

            {err && <div className="results-error nexus-card">{err}</div>}

            {orders.length ? (
                <div className="inv-table-wrap">
                    <table className="inv-table inv-orders-table">
                        <thead>
                            <tr>
                                <th>Ordered</th>
                                <th>Vendor</th>
                                <th>Expected</th>
                                <th>Deliver to</th>
                                <th>Materials</th>
                                <th className="num">Units</th>
                                <th>PI</th>
                                <th>Status</th>
                                {canMove && <th />}
                            </tr>
                        </thead>
                        <tbody>
                            {orders.map((o) => {
                                const due = dueLabel(o);
                                const lines = o.lines || [];
                                // Part received: the row lists what is still to
                                // come, line by line, not what was ordered.
                                const part = isPartReceived(o);
                                const pending = orderPending(o);
                                const listed = part ? lines.filter((l) => linePending(l) > 0) : lines;
                                const preview = listed
                                    .slice(0, 2)
                                    .map((l) =>
                                        part
                                            ? `${l.material_name} ${fmt(linePending(l))} of ${fmt(l.qty_base)}`
                                            : `${l.material_name} ${fmt(l.qty_base)}`
                                    )
                                    .join(' · ');
                                const more = listed.length - 2;
                                const linesTitle = lines
                                    .map((l) =>
                                        part
                                            ? `${l.material_name} × ${fmt(l.qty_base)} ${l.base_unit} — ${linePending(l) > 0 ? `${fmt(linePending(l))} to come` : 'all received'}`
                                            : `${l.material_name} × ${fmt(l.qty_base)} ${l.base_unit}`
                                    )
                                    .join(', ');
                                return (
                                    <tr key={o.id} className={`inv-order-row is-${o.status}${part ? ' is-part' : ''}`}>
                                        <td className="inv-when inv-order-when">
                                            <span className="inv-when-date">{fmtDateInput(o.ordered_on)}</span>
                                            {o.reference && <span className="inv-when-time">{o.reference}</span>}
                                            {showRecorded && o.created_at && (
                                                <span
                                                    className="inv-when-recorded"
                                                    title="When this order was actually recorded, and by whom"
                                                >
                                                    rec {fmtRecorded(new Date(o.created_at))}
                                                    {(o.created_by_name || o.created_by) && (
                                                        <> · {o.created_by_name || o.created_by}</>
                                                    )}
                                                </span>
                                            )}
                                        </td>
                                        <td className="inv-mat-cell inv-order-vendor">{o.vendor_name || '—'}</td>
                                        <td className="inv-order-expected">
                                            <span className="inv-when-date">{o.expected_on ? fmtDateInput(o.expected_on) : <span className="inv-dash">·</span>}</span>
                                            {due && <span className={`inv-due${due.tone ? ` is-${due.tone}` : ''}`}>{due.text}</span>}
                                        </td>
                                        <td className="inv-route inv-order-dest">
                                            {o.destination_name || (o.direct_dispatch ? 'Direct' : <span className="inv-dash">·</span>)}
                                            {o.direct_dispatch && (
                                                <span className="inv-inactive-tag">{o.destination_name ? 'direct' : 'site TBD'}</span>
                                            )}
                                        </td>
                                        <td className="inv-details inv-order-lines-cell" title={linesTitle}>
                                            {part && <span className="inv-due inv-order-tocome">Still to come</span>}
                                            {preview}
                                            {more > 0 && <span className="inv-vendor-supplies-more"> +{more}</span>}
                                        </td>
                                        <td className="num inv-qty inv-order-units">
                                            {fmt(orderUnits(o))}
                                            {part && <span className="inv-due is-warning">{fmt(pending)} to come</span>}
                                        </td>
                                        <td className="inv-order-pi">
                                            {o.pi_path ? (
                                                <a className="chip chip-tool" href={apiUrl(o.pi_path)} target="_blank" rel="noreferrer" title={o.pi_name || 'Proforma invoice'}>
                                                    <Icon name="file" />
                                                    PI
                                                </a>
                                            ) : canMove && o.status === 'placed' ? (
                                                <PiPicker compact name="" uploading={piBusyId === o.id} onPick={(f) => attachPi(o, f)} />
                                            ) : (
                                                <span className="inv-dash">·</span>
                                            )}
                                        </td>
                                        <td className="inv-order-status">
                                            <span className={`inv-kbadge inv-order-badge is-${part ? 'part' : o.status}`}>
                                                {part
                                                    ? 'part received'
                                                    : o.status === 'received' && o.receipt_count > 0
                                                      ? `received · ${fmt(o.receipt_count)} receipt${o.receipt_count === 1 ? '' : 's'}`
                                                      : o.status}
                                            </span>
                                            {o.status === 'received' && pending > 0 && (
                                                <span className="inv-due">{fmt(pending)} not delivered</span>
                                            )}
                                        </td>
                                        {canMove && (
                                            <td className="inv-row-actions">
                                                {o.status === 'placed' && confirmCancelId !== o.id && (
                                                    <>
                                                        <button
                                                            type="button"
                                                            className={o.id === leadOrderId ? 'btn-primary btn-sm' : 'chip chip-tool'}
                                                            onClick={() => onGoto('receive', { order: o })}
                                                        >
                                                            Receive
                                                        </button>
                                                        {/* Stock has arrived against it, so it
                                                            can be closed short, not cancelled. */}
                                                        <button type="button" className="chip chip-tool" onClick={() => setConfirmCancelId(o.id)}>
                                                            {part ? 'Close' : 'Cancel'}
                                                        </button>
                                                    </>
                                                )}
                                                {o.status === 'placed' && confirmCancelId === o.id && !part && (
                                                    <span className="inv-void-ask" role="alert">
                                                        <span>Cancel this order with {o.vendor_name}?</span>
                                                        <button type="button" className="chip chip-tool chip-danger" onClick={() => setStatus(o, 'cancelled')}>
                                                            Cancel order
                                                        </button>
                                                        <button type="button" className="chip chip-tool" onClick={() => setConfirmCancelId(null)}>
                                                            Keep
                                                        </button>
                                                    </span>
                                                )}
                                                {o.status === 'placed' && confirmCancelId === o.id && part && (
                                                    <span className="inv-void-ask" role="alert">
                                                        <span>Close with {fmt(pending)} units not delivered?</span>
                                                        <button type="button" className="chip chip-tool chip-danger" onClick={() => setStatus(o, 'received')}>
                                                            Close order
                                                        </button>
                                                        <button type="button" className="chip chip-tool" onClick={() => setConfirmCancelId(null)}>
                                                            Keep open
                                                        </button>
                                                    </span>
                                                )}
                                                {o.status === 'cancelled' && (
                                                    <button type="button" className="chip chip-tool" onClick={() => setStatus(o, 'placed')}>
                                                        Reopen
                                                    </button>
                                                )}
                                            </td>
                                        )}
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            ) : !loading ? (
                <EmptyState
                    icon="clip"
                    title={filter === 'open' ? 'No open orders' : `No ${filter === 'all' ? '' : filter + ' '}orders`}
                    action={
                        canMove && mode == null ? (
                            <button type="button" className="btn-primary" onClick={() => setMode('new')}>
                                Log an order
                            </button>
                        ) : null
                    }
                >
                    {filter === 'open'
                        ? 'Orders placed with vendors appear here until they are received or cancelled.'
                        : 'Change the filter to see other orders.'}
                </EmptyState>
            ) : null}
        </section>
    );
}

// showRecorded (super admin only): stamp the purchase order being received and
// the recent-receipts list with when each was actually keyed in, and by whom.
function ReceiveView({ inventory, canMove, showRecorded = false, onDone, onGoto, order, onOrderConsumed }) {
    const { materials, vendors, locations, balances, createMovementsBatch, createLocation, uploadPhoto, reload, fetchMovements } = inventory;
    // Bumped after every successful receipt so the recent list refetches.
    const [recentTick, setRecentTick] = useState(0);
    const activeMaterials = materials.filter((m) => m.active);
    const activeVendors = (vendors || []).filter((v) => v.active);
    const activeLocations = locations.filter((l) => l.active);
    const stores = activeLocations.filter((l) => l.kind === 'store');
    const matById = useMemo(() => new Map(activeMaterials.map((m) => [m.id, m])), [activeMaterials]);
    const balMap = useBalanceMap(balances);

    const [vendorId, setVendorId] = useState('');
    const [toLocationId, setToLocationId] = useState('');
    const [occurredOn, setOccurredOn] = useState(todayDateInput);
    const [reference, setReference] = useState('');
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    const { lines, addLine, removeLine, updateLine, resetLines, replaceLines } = useOrderLines();
    const draft = useFormDraft('stellar-matter.draft.receive', {
        // Receiving a purchase order pre-fills the form; the order wins.
        enabled: !order,
        snapshot: { vendorId, toLocationId, reference, note, occurredOn, lines: draftLines(lines) },
        isDirty: linesDirty(lines) || Boolean(reference || note),
        restore: (d) => {
            if (d.vendorId) setVendorId(d.vendorId);
            if (d.toLocationId) setToLocationId(d.toLocationId);
            setReference(d.reference || '');
            setNote(d.note || '');
            if (d.occurredOn) setOccurredOn(d.occurredOn);
            if (Array.isArray(d.lines) && d.lines.length) replaceLines(d.lines);
        }
    });
    const discardDraft = () => {
        resetLines();
        setReference('');
        setNote('');
        setOccurredOn(todayDateInput());
    };
    // Set when this receipt fulfils a purchase order; sent as order_id so the
    // server links the movements and closes the order in one transaction.
    const [orderId, setOrderId] = useState(null);
    const [orderLabel, setOrderLabel] = useState('');
    // The order row itself, kept so the header can show when it was recorded.
    const [orderMeta, setOrderMeta] = useState(null);
    // A part delivery leaves the order open; ticking this closes it anyway.
    const [closeShort, setCloseShort] = useState(false);

    const vendor = activeVendors.find((v) => v.id === vendorId) || null;

    useEffect(() => {
        if (!toLocationId && stores.length) {
            setToLocationId(pickDefaultStore(stores, balMap, activeMaterials, LS_RECEIVE_DEST));
        }
    }, [stores, toLocationId, balMap, activeMaterials]);

    // Pre-fill from a purchase order handed over by the Orders view.
    useEffect(() => {
        if (!order) return;
        setOrderId(order.id);
        setOrderLabel(`${order.reference ? `${order.reference} · ` : ''}${order.vendor_name || 'order'}`);
        setOrderMeta(order);
        if (order.vendor_id) setVendorId(order.vendor_id);
        if (order.destination_location_id) setToLocationId(order.destination_location_id);
        if (order.reference) setReference(order.reference);
        // Only what is still to come: a second delivery starts from the
        // balance, in the order's packs where that divides evenly.
        replaceLines(
            (order.lines || [])
                .filter((l) => linePending(l) > 0)
                .map((l) => {
                    const pending = linePending(l);
                    const size = Number(l.pack_size) || 1;
                    const whole = pending % size === 0;
                    return {
                        materialId: l.material_id,
                        packSize: String(whole ? size : 1),
                        packQty: String(whole ? pending / size : pending)
                    };
                })
        );
        setCloseShort(false);
        setErr(null);
    }, [order, replaceLines]);

    function dropOrder() {
        setCloseShort(false);
        setOrderId(null);
        setOrderLabel('');
        setOrderMeta(null);
        if (onOrderConsumed) onOrderConsumed();
    }

    // Default a line's pack size from its material the moment one is chosen.
    function onPickMaterial(key, materialId) {
        const m = matById.get(materialId);
        updateLine(key, {
            materialId,
            packSize: m ? String(m.default_pack_size || 1) : ''
        });
    }

    async function onPickPhoto(key, file) {
        updateLine(key, { uploading: true });
        try {
            const url = await uploadPhoto(file);
            updateLine(key, { photoUrl: url, uploading: false });
        } catch (e) {
            updateLine(key, { uploading: false });
            setErr(`Photo upload failed: ${e.message || e}`);
        }
    }

    const validLines = lines.filter((l) => l.materialId && Number(l.packQty) > 0);
    const totalUnits = validLines.reduce((s, l) => s + (Number(l.packSize) || 0) * (Number(l.packQty) || 0), 0);
    const anyUploading = lines.some((l) => l.uploading);

    // What the order would still be owed after this receipt, per material.
    const orderShortBy = (() => {
        if (!orderId || !orderMeta) return 0;
        const owed = new Map();
        for (const l of orderMeta.lines || []) owed.set(l.material_id, (owed.get(l.material_id) || 0) + linePending(l));
        for (const l of validLines) {
            if (!owed.has(l.materialId)) continue;
            owed.set(l.materialId, owed.get(l.materialId) - (Number(l.packSize) || 0) * (Number(l.packQty) || 0));
        }
        let short = 0;
        for (const v of owed.values()) short += Math.max(0, v);
        return short;
    })();

    async function onSubmit(e) {
        e.preventDefault();
        setErr(null);
        if (!toLocationId) return setErr('Select a destination.');
        if (!validLines.length) return setErr('Add at least one material with a pack count.');
        setBusy(true);
        try {
            const result = await createMovementsBatch({
                kind: 'receipt',
                to_location_id: toLocationId,
                order_id: orderId || undefined,
                close_order: orderId && closeShort && orderShortBy > 0 ? true : undefined,
                vendor_id: vendorId || undefined,
                reference: reference || undefined,
                note: note || undefined,
                occurred_at: dateInputToIso(occurredOn),
                lines: validLines.map((l) => ({
                    material_id: l.materialId,
                    pack_size: Number(l.packSize) || 1,
                    pack_qty: Number(l.packQty),
                    photo_path: l.photoUrl || undefined
                }))
            });
            await reload();
            const n = (result.movements && result.movements.length) || validLines.length;
            rememberLocation(LS_RECEIVE_DEST, toLocationId);
            // A part delivery leaves the order open with the balance on it.
            const orderOpen = Boolean(orderId && result.order && result.order.status === 'placed');
            const orderTail = !orderId
                ? ''
                : orderOpen
                  ? ` — ${fmt(orderPending(result.order))} still to come on order ${orderLabel}`
                  : ` — order ${orderLabel} closed`;
            onDone(
                `Received ${fmt(totalUnits)} units across ${fmt(n)} material${n === 1 ? '' : 's'}${orderTail}.`,
                // Undoing voids the stock, which puts the quantity back on an
                // open order. A closed order stays closed, so a receipt that
                // closed one is corrected from the Ledger.
                orderId && !orderOpen ? undefined : { undoIds: (result.movements || []).map((m) => m.id) }
            );
            if (orderId) dropOrder();
            resetLines();
            setReference('');
            setNote('');
            setOccurredOn(todayDateInput());
            setRecentTick((t) => t + 1);
        } catch (e2) {
            setErr(String(e2.message || e2));
        } finally {
            setBusy(false);
        }
    }

    if (!canMove) return <ReadOnlyNotice />;
    if (!activeMaterials.length || !stores.length) {
        return (
            <EmptyState
                icon="in"
                title="Set up a store first"
                action={
                    <button type="button" className="btn-primary" onClick={() => onGoto('catalog')}>
                        Go to Catalog
                    </button>
                }
            >
                You need at least one material and a store location before recording receipts.
            </EmptyState>
        );
    }

    const destination = activeLocations.find((l) => l.id === toLocationId) || null;

    return (
        <>
        <div className="inv-form-layout">
            <section className="inv-panel">
                <SectionHead
                    title="Receive from vendor"
                    caption={
                        orderId ? (
                            <>
                                Receiving purchase order {orderLabel} —{' '}
                                {orderShortBy > 0
                                    ? closeShort
                                        ? `closing it with ${fmt(orderShortBy)} units not delivered`
                                        : `${fmt(orderShortBy)} units stay on the order for the next delivery`
                                    : 'recording this completes the order'}
                                {showRecorded && orderMeta && orderMeta.created_at && (
                                    <RecordedStamp
                                        at={orderMeta.created_at}
                                        who={orderMeta.created_by_name || orderMeta.created_by}
                                        what="order"
                                        className="inv-sechead-rec"
                                    />
                                )}
                            </>
                        ) : (
                            'One vendor, one delivery — add every material on the docket'
                        )
                    }
                >
                    {orderId && (
                        <button type="button" className="chip chip-tool" onClick={dropOrder}>
                            Not this order
                        </button>
                    )}
                </SectionHead>
                <form id="inv-receive-form" className="inv-order-form" onSubmit={onSubmit} onKeyDown={submitOnCtrlEnter}>
                    <DraftNote restoredAt={draft.restoredAt} source={draft.source} onDiscard={discardDraft} />
                    <FormStep n="01" title="From whom & where" hint="Applies to every line below">
                        <label className="inv-field">
                            <span>Vendor</span>
                            <select value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
                                <option value="">— none —</option>
                                {activeVendors.map((v) => (
                                    <option key={v.id} value={v.id}>{v.name}</option>
                                ))}
                            </select>
                        </label>
                        <label className="inv-field">
                            <span>Destination store</span>
                            <LocationCombobox
                                value={toLocationId}
                                onChange={setToLocationId}
                                locations={activeLocations}
                                required
                                defaultKind="store"
                                createLocation={createLocation}
                                reload={reload}
                            />
                        </label>
                        <label className="inv-field">
                            <span>Date</span>
                            <input
                                type="date"
                                value={occurredOn}
                                onChange={(e) => setOccurredOn(e.target.value)}
                                required
                            />
                        </label>
                        <label className="inv-field">
                            <span>Reference / invoice #</span>
                            <input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Optional" />
                        </label>
                        <label className="inv-field inv-field-wide">
                            <span>Note</span>
                            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />
                        </label>
                    </FormStep>

                    <div className="inv-order-lines">
                        <div className="inv-order-lines-head">
                            <span className="inv-fs-n">02</span>
                            <div className="inv-fs-titles">
                                <span className="inv-fs-title">Materials received</span>
                                <span className="inv-fs-hint">Pack size defaults from the catalog — override if the box differs</span>
                            </div>
                        </div>
                        <div className="inv-line-table-wrap">
                            <table className="inv-line-table">
                                <thead>
                                    <tr>
                                        <th className="inv-lt-mat">Material</th>
                                        <th className="inv-lt-num">Pack size</th>
                                        <th className="inv-lt-num">Packs</th>
                                        <th className="inv-lt-num">= Units</th>
                                        <th className="inv-lt-photo">Photo</th>
                                        <th aria-label="Remove" />
                                    </tr>
                                </thead>
                                <tbody>
                                    {lines.map((l) => {
                                        const lineTotal = (Number(l.packSize) || 0) * (Number(l.packQty) || 0);
                                        const m = matById.get(l.materialId);
                                        const unit = m ? m.base_unit : '';
                                        return (
                                            <tr key={l.key}>
                                                <td className="inv-lt-mat" data-label="Material">
                                                    <MaterialSelect
                                                        value={l.materialId}
                                                        onChange={(v) => onPickMaterial(l.key, v)}
                                                        materials={activeMaterials}
                                                        vendor={vendor}
                                                    />
                                                </td>
                                                <td className="inv-lt-num" data-label="Pack size">
                                                    <StepInput
                                                        value={l.packSize}
                                                        onChange={(v) => updateLine(l.key, { packSize: v })}
                                                        ariaLabel="Pack size"
                                                    />
                                                </td>
                                                <td className="inv-lt-num" data-label="Packs">
                                                    <StepInput
                                                        value={l.packQty}
                                                        onChange={(v) => updateLine(l.key, { packQty: v })}
                                                        ariaLabel="Number of packs"
                                                    />
                                                </td>
                                                <td className="inv-lt-num inv-lt-total" data-label="= Units">
                                                    {lineTotal > 0 ? `${fmt(lineTotal)}${unit ? ` ${unit}` : ''}` : '—'}
                                                </td>
                                                <td className="inv-lt-photo" data-label="Photo">
                                                    <LinePhoto
                                                        url={l.photoUrl}
                                                        uploading={l.uploading}
                                                        onPick={(f) => onPickPhoto(l.key, f)}
                                                        onClear={() => updateLine(l.key, { photoUrl: '' })}
                                                    />
                                                </td>
                                                <td className="inv-lt-x" data-label="">
                                                    <button
                                                        type="button"
                                                        className="inv-line-remove"
                                                        onClick={() => removeLine(l.key)}
                                                        disabled={lines.length === 1}
                                                        aria-label="Remove line"
                                                    >
                                                        ×
                                                    </button>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                        <button type="button" className="inv-line-add" onClick={addLine}>
                            + Add material
                        </button>
                        {orderId && orderShortBy > 0 && (
                            <label className="inv-toggle inv-toggle-field">
                                <input
                                    type="checkbox"
                                    className="inv-toggle-input"
                                    checked={closeShort}
                                    onChange={(e) => setCloseShort(e.target.checked)}
                                />
                                <span className="inv-toggle-track" aria-hidden="true">
                                    <span className="inv-toggle-thumb" />
                                </span>
                                <span className="inv-toggle-label">
                                    Nothing more is coming — close the order {fmt(orderShortBy)} units short
                                </span>
                            </label>
                        )}
                    </div>
                </form>
            </section>

            <MovementDocket
                formId="inv-receive-form"
                heading="Receipt docket"
                sign="+"
                total={totalUnits}
                ready={validLines.length > 0}
                facts={[
                    ['Vendor', vendor ? vendor.name : '—'],
                    ['Into', destination ? destination.name : '—', 'inv-docket-strong'],
                    ['Date', fmtDateInput(occurredOn)],
                    ['With photo', `${fmt(validLines.filter((l) => l.photoUrl).length)} of ${fmt(validLines.length)}`],
                    ...(orderId
                        ? [
                              [
                                  'Order',
                                  orderShortBy > 0
                                      ? closeShort
                                          ? `closes ${fmt(orderShortBy)} short`
                                          : `${fmt(orderShortBy)} still to come`
                                      : 'complete'
                              ]
                          ]
                        : [])
                ]}
                lines={validLines.map((l) => {
                    const m = matById.get(l.materialId);
                    return {
                        key: l.key,
                        name: m ? m.name : '—',
                        qty: (Number(l.packSize) || 0) * (Number(l.packQty) || 0),
                        unit: m ? m.base_unit : ''
                    };
                })}
                err={err}
                disabled={busy || anyUploading || !validLines.length}
                label={busy ? 'Recording…' : anyUploading ? 'Uploading photo…' : 'Record receipt'}
            />
        </div>
            <RecentMovements
                kind="receipt"
                title="Recent receipts"
                fetchMovements={fetchMovements}
                tick={recentTick}
                showRecorded={showRecorded}
            />
        </>
    );
}

// Small mono stamp: "rec 9/21/2026 10:48 · Ramesh Kumar". Shown to super
// admins only; `what` names the thing recorded for the tooltip.
function RecordedStamp({ at, who, what = 'entry', className = 'inv-when-recorded' }) {
    const d = new Date(at);
    if (Number.isNaN(d.getTime())) return null;
    return (
        <span className={className} title={`When this ${what} was actually recorded, and by whom`}>
            rec {fmtRecorded(d)}
            {who && <> · {who}</>}
        </span>
    );
}

// The last few movements of one kind, under the Receive / Dispatch form, so
// the operator sees what just went through and a super admin sees when each
// was actually keyed in. Receipts show only the destination; dispatches show
// the route.
const RECENT_MOVEMENTS = 8;

function RecentMovements({ kind, title, fetchMovements, tick, showRecorded }) {
    const [rows, setRows] = useState([]);
    const [err, setErr] = useState(null);
    const isDispatch = kind === 'dispatch';

    useEffect(() => {
        let alive = true;
        fetchMovements({ kind, limit: RECENT_MOVEMENTS, voided: 'exclude' })
            .then((j) => { if (alive) { setRows(j.movements || []); setErr(null); } })
            .catch((e) => { if (alive) setErr(String(e.message || e)); });
        return () => { alive = false; };
    }, [fetchMovements, kind, tick]);

    if (err) return null;
    if (!rows.length) return null;

    return (
        <section className="inv-panel inv-recent">
            <SectionHead title={title} caption={`Last ${fmt(rows.length)} recorded`} />
            <div className="inv-table-wrap">
                <table className="inv-table inv-ledger-table inv-recent-table">
                    <thead>
                        <tr>
                            <th>When</th>
                            <th>Type</th>
                            <th>Material</th>
                            <th>{isDispatch ? 'Movement' : 'Into'}</th>
                            <th className="num">Qty</th>
                            <th>Details</th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((r) => {
                            const when = new Date(r.occurred_at);
                            return (
                                <tr key={r.id}>
                                    <td className="inv-when">
                                        <span className="inv-when-date">{when.toLocaleDateString()}</span>
                                        {fmtWhenTime(when) && <span className="inv-when-time">{fmtWhenTime(when)}</span>}
                                        {showRecorded && r.created_at && (
                                            <RecordedStamp at={r.created_at} who={r.created_by_name || r.created_by} what={kind} />
                                        )}
                                    </td>
                                    <td><span className={`inv-kbadge inv-k-${r.kind}`}>{r.kind}</span></td>
                                    <td className="inv-mat-cell">{r.material_name}</td>
                                    <td className="inv-route">
                                        {isDispatch ? (
                                            <>
                                                {r.from_location_name || '—'}
                                                <span className="inv-arrow">→</span>
                                                {r.to_location_name || '—'}
                                            </>
                                        ) : (
                                            r.to_location_name || '—'
                                        )}
                                    </td>
                                    <td className="num inv-qty">
                                        {fmt(r.qty_base)}<span className="inv-unit">{r.base_unit}</span>
                                    </td>
                                    <td className="muted small inv-details">
                                        {(r.vendor_name || r.vendor) && <div>Vendor: {r.vendor_name || r.vendor}</div>}
                                        {r.reference && <div>Ref: {r.reference}</div>}
                                        {!r.vendor_name && !r.vendor && !r.reference && !isDispatch && <span className="inv-dash">·</span>}
                                        {isDispatch && <ChallanButton movementId={r.id} />}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </section>
    );
}

// -- Dispatch --------------------------------------------------------------

// showRecorded (super admin only): stamp the recent-dispatches list with when
// each was actually keyed in, and by whom.
function DispatchView({ inventory, canMove, showRecorded = false, onDone, onGoto }) {
    const { materials, locations, balances, createMovementsBatch, createLocation, uploadPhoto, reload, syncBusLocations, fetchMovements } = inventory;
    // Bumped after every successful dispatch so the recent list refetches.
    const [recentTick, setRecentTick] = useState(0);
    const buOptions = useBuOptions();
    const activeMaterials = materials.filter((m) => m.active);
    const activeLocations = locations.filter((l) => l.active);
    const stores = activeLocations.filter((l) => l.kind === 'store');
    const buLabLocations = activeLocations.filter((l) => l.kind === 'business_unit' || l.kind === 'lab');
    const otherLocations = activeLocations.filter(
        (l) => l.kind !== 'store' && l.kind !== 'business_unit' && l.kind !== 'lab'
    );
    const balMap = useBalanceMap(balances);
    const matById = useMemo(() => new Map(activeMaterials.map((m) => [m.id, m])), [activeMaterials]);

    const [fromLocationId, setFromLocationId] = useState('');
    const [toLocationId, setToLocationId] = useState('');
    const [occurredOn, setOccurredOn] = useState(todayDateInput);
    const [reference, setReference] = useState('');
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    const { lines, addLine, removeLine, updateLine, resetLines, replaceLines } = useOrderLines();
    const draft = useFormDraft('stellar-matter.draft.dispatch', {
        snapshot: { fromLocationId, toLocationId, reference, note, occurredOn, lines: draftLines(lines) },
        isDirty: linesDirty(lines) || Boolean(reference || note),
        restore: (d) => {
            if (d.fromLocationId) setFromLocationId(d.fromLocationId);
            if (d.toLocationId) setToLocationId(d.toLocationId);
            setReference(d.reference || '');
            setNote(d.note || '');
            if (d.occurredOn) setOccurredOn(d.occurredOn);
            if (Array.isArray(d.lines) && d.lines.length) replaceLines(d.lines);
        }
    });
    const discardDraft = () => {
        resetLines();
        setToLocationId('');
        setReference('');
        setNote('');
        setOccurredOn(todayDateInput());
    };

    useEffect(() => {
        if (!buOptions.options.length) return;
        syncBusLocations(buOptions.options);
    }, [syncBusLocations, buOptions.options]);

    useEffect(() => {
        if (fromLocationId) return;
        if (stores.length) setFromLocationId(pickDefaultStore(stores, balMap, activeMaterials, LS_DISPATCH_FROM));
        else if (buLabLocations.length) setFromLocationId(buLabLocations[0].id);
        else if (activeLocations.length) setFromLocationId(activeLocations[0].id);
    }, [stores, buLabLocations, activeLocations, fromLocationId, balMap, activeMaterials]);

    useEffect(() => {
        if (toLocationId && toLocationId !== ALL_BUS_DEST && toLocationId === fromLocationId) {
            setToLocationId('');
        }
    }, [fromLocationId, toLocationId]);

    const buLabDestinations = activeLocations.filter(
        (l) => l.id !== fromLocationId && (l.kind === 'business_unit' || l.kind === 'lab')
    );
    const otherDestinations = activeLocations.filter(
        (l) => l.id !== fromLocationId && l.kind !== 'business_unit' && l.kind !== 'lab'
    );
    const isAllBus = toLocationId === ALL_BUS_DEST;
    const [reviewingAllBus, setReviewingAllBus] = useState(false);
    // Any edit after the review was shown invalidates it.
    useEffect(() => {
        setReviewingAllBus(false);
    }, [toLocationId, fromLocationId, lines]);
    const allBuEstimate = Math.max(buLabDestinations.length, buOptions.options.length);
    const destCount = isAllBus ? Math.max(allBuEstimate, 1) : 1;
    const source = activeLocations.find((l) => l.id === fromLocationId) || null;
    const dest = activeLocations.find((l) => l.id === toLocationId) || null;

    const fromGroups = useMemo(() => {
        const g = [];
        if (stores.length) g.push({ label: 'Stores & warehouses', items: stores });
        if (buLabLocations.length) g.push({ label: 'Business units & labs', items: buLabLocations });
        if (otherLocations.length) g.push({ label: 'Other locations', items: otherLocations });
        return g;
    }, [stores, buLabLocations, otherLocations]);

    const toGroups = useMemo(() => {
        const g = [];
        if (buLabDestinations.length) g.push({ label: 'Business units & labs', items: buLabDestinations });
        if (otherDestinations.length) g.push({ label: 'Other locations', items: otherDestinations });
        return g;
    }, [buLabDestinations, otherDestinations]);

    const toSpecialOptions = useMemo(() => {
        if (allBuEstimate > 0 || buOptions.options.length > 0) {
            return [{
                value: ALL_BUS_DEST,
                label: `All BUs & labs${allBuEstimate > 0 ? ` (${allBuEstimate})` : ''}`
            }];
        }
        return [];
    }, [allBuEstimate, buOptions.options.length]);

    function onPickMaterial(key, materialId) {
        const m = matById.get(materialId);
        updateLine(key, { materialId, packSize: m ? String(m.default_pack_size || 1) : '' });
    }

    async function onPickPhoto(key, file) {
        updateLine(key, { uploading: true });
        try {
            const url = await uploadPhoto(file);
            updateLine(key, { photoUrl: url, uploading: false });
        } catch (e) {
            updateLine(key, { uploading: false });
            setErr(`Photo upload failed: ${e.message || e}`);
        }
    }

    // Enrich each line with its derived qty, source availability and overdraw.
    const decorated = lines.map((l) => {
        const qty = (Number(l.packSize) || 0) * (Number(l.packQty) || 0);
        const available = l.materialId && fromLocationId ? balMap.get(balanceKey(l.materialId, fromLocationId)) || 0 : 0;
        const required = qty * destCount;
        const overdraw = qty > 0 && required > available;
        // The catalog rate, or one typed here for a material that has none
        // (saved to the catalog with the dispatch).
        const catalogRate = rateOf(matById.get(l.materialId));
        const typedText = l.rate != null ? String(l.rate).trim() : '';
        const typed = typedText !== '' ? Number(typedText) : null;
        const typedOk = typed != null && Number.isFinite(typed) && typed >= 0;
        const unitRate = catalogRate ?? (typedOk ? typed : null);
        const rateInvalid = catalogRate == null && typedText !== '' && !typedOk;
        const amount = unitRate != null ? Math.round(required * unitRate * 100) / 100 : null;
        return { ...l, qty, available, required, overdraw, catalogRate, unitRate, rateInvalid, amount };
    });
    const validLines = decorated.filter((l) => l.materialId && l.qty > 0);
    const totalOut = validLines.reduce((s, l) => s + l.required, 0);
    const anyOverdraw = validLines.some((l) => l.overdraw);
    const anyUploading = lines.some((l) => l.uploading);
    const pricedLines = validLines.filter((l) => l.amount != null);
    const totalValue = pricedLines.reduce((s, l) => s + l.amount, 0);
    const badRate = decorated.some((l) => l.rateInvalid);

    async function onSubmit(e) {
        e.preventDefault();
        setErr(null);
        if (badRate) return setErr('A rate must be a price of 0 or more.');
        if (!fromLocationId) return setErr('Select a source.');
        if (!toLocationId) return setErr('Select a destination.');
        if (!isAllBus && fromLocationId === toLocationId) return setErr('Source and destination must differ.');
        if (!validLines.length) return setErr('Add at least one material with a pack count.');
        if (isAllBus && allBuEstimate === 0) {
            return setErr('No business units or labs available. Sync client locations or add destinations in Catalog.');
        }
        // Every line goes to every BU and lab: show the scale and ask once more.
        if (isAllBus && !reviewingAllBus) {
            setReviewingAllBus(true);
            return;
        }
        setReviewingAllBus(false);
        setBusy(true);
        try {
            const result = await createMovementsBatch({
                kind: 'dispatch',
                from_location_id: fromLocationId,
                ...(isAllBus ? { to_all_bus: true } : { to_location_id: toLocationId }),
                // Unrecorded receipts still get dispatched — let stock go negative
                // so the shortfall is visible in the ledger instead of unrecorded.
                // Sent unconditionally: client-side balances can be stale, and a
                // dispatch must never bounce on the server's stock guard.
                allow_negative: true,
                reference: reference || undefined,
                note: note || undefined,
                occurred_at: dateInputToIso(occurredOn),
                lines: validLines.map((l) => ({
                    material_id: l.materialId,
                    pack_size: Number(l.packSize) || 1,
                    pack_qty: Number(l.packQty),
                    photo_path: l.photoUrl || undefined,
                    unit_rate: l.catalogRate == null && l.unitRate != null ? l.unitRate : undefined
                }))
            });
            await reload();
            const moved = (result.movements && result.movements.length) || validLines.length;
            rememberLocation(LS_DISPATCH_FROM, fromLocationId);
            if (isAllBus) {
                const nDest = (result.destination_names && result.destination_names.length) || destCount;
                onDone(`Dispatched ${fmt(validLines.length)} material${validLines.length === 1 ? '' : 's'} to ${fmt(nDest)} BUs/labs (${fmt(moved)} movements).`);
            } else {
                onDone(
                    `Dispatched ${fmt(validLines.length)} material${validLines.length === 1 ? '' : 's'} to ${dest ? dest.name : ''}.`,
                    {
                        undoIds: (result.movements || []).map((m) => m.id),
                        challanFor: result.movements && result.movements[0] ? result.movements[0].id : null
                    }
                );
            }
            resetLines();
            setReference('');
            setNote('');
            setOccurredOn(todayDateInput());
            setRecentTick((t) => t + 1);
        } catch (e2) {
            setErr(String(e2.message || e2));
        } finally {
            setBusy(false);
        }
    }

    if (!canMove) return <ReadOnlyNotice />;
    if (!activeMaterials.length) {
        return (
            <EmptyState
                icon="out"
                title="Add materials first"
                action={
                    <button type="button" className="btn-primary" onClick={() => onGoto('catalog')}>
                        Go to Catalog
                    </button>
                }
            >
                Create a material catalog before recording dispatches or BU-to-BU transfers.
            </EmptyState>
        );
    }
    if (!activeLocations.length && buOptions.options.length === 0) {
        return (
            <EmptyState
                icon="out"
                title="Need locations"
                action={
                    <button type="button" className="btn-primary" onClick={() => onGoto('catalog')}>
                        Go to Catalog
                    </button>
                }
            >
                Add store, business unit, or lab locations before dispatching stock.
            </EmptyState>
        );
    }

    return (
        <>
        <div className="inv-form-layout">
            <section className="inv-panel">
                <SectionHead
                    title="Dispatch or transfer stock"
                    caption="Pick where it goes, then list every material in the shipment"
                />
                <form id="inv-dispatch-form" className="inv-order-form" onSubmit={onSubmit} onKeyDown={submitOnCtrlEnter}>
                    <DraftNote restoredAt={draft.restoredAt} source={draft.source} onDiscard={discardDraft} />
                    <FormStep n="01" title="Route & paperwork" hint="Applies to every line below">
                        <label className="inv-field">
                            <span>From</span>
                            <LocationCombobox
                                value={fromLocationId}
                                onChange={setFromLocationId}
                                locations={activeLocations}
                                groups={fromGroups}
                                required
                                defaultKind="store"
                                createLocation={createLocation}
                                reload={reload}
                            />
                        </label>
                        <label className="inv-field">
                            <span>To</span>
                            <LocationCombobox
                                value={toLocationId}
                                onChange={setToLocationId}
                                locations={activeLocations.filter((l) => l.id !== fromLocationId)}
                                groups={toGroups}
                                specialOptions={toSpecialOptions}
                                required
                                defaultKind="business_unit"
                                createLocation={createLocation}
                                reload={reload}
                            />
                        </label>
                        <label className="inv-field">
                            <span>Date</span>
                            <input
                                type="date"
                                value={occurredOn}
                                onChange={(e) => setOccurredOn(e.target.value)}
                                required
                            />
                        </label>
                        <label className="inv-field">
                            <span>Reference</span>
                            <input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Optional" />
                        </label>
                        <label className="inv-field inv-field-wide">
                            <span>Note</span>
                            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />
                        </label>
                    </FormStep>

                    <div className="inv-order-lines">
                        <div className="inv-order-lines-head">
                            <span className="inv-fs-n">02</span>
                            <div className="inv-fs-titles">
                                <span className="inv-fs-title">Materials in this shipment</span>
                                <span className="inv-fs-hint">
                                    {isAllBus && destCount > 1
                                        ? `Quantities are per destination · ${fmt(destCount)} sites`
                                        : 'Pack size defaults from the catalog — override if needed'}
                                </span>
                            </div>
                        </div>
                        <div className="inv-line-table-wrap">
                            <table className="inv-line-table">
                                <thead>
                                    <tr>
                                        <th className="inv-lt-mat">Material</th>
                                        <th className="inv-lt-num">Pack size</th>
                                        <th className="inv-lt-num">Packs</th>
                                        <th className="inv-lt-num">= Units</th>
                                        <th className="inv-lt-num">Available</th>
                                        <th className="inv-lt-num inv-lt-rate">Rate (₹)</th>
                                        <th className="inv-lt-photo">Photo</th>
                                        <th aria-label="Remove" />
                                    </tr>
                                </thead>
                                <tbody>
                                    {decorated.map((l) => {
                                        const m = matById.get(l.materialId);
                                        const unit = m ? m.base_unit : '';
                                        return (
                                            <tr key={l.key} className={l.overdraw ? 'is-overdraw' : ''}>
                                                <td className="inv-lt-mat" data-label="Material">
                                                    <MaterialSelect
                                                        value={l.materialId}
                                                        onChange={(v) => onPickMaterial(l.key, v)}
                                                        materials={activeMaterials}
                                                        vendor={null}
                                                    />
                                                </td>
                                                <td className="inv-lt-num" data-label="Pack size">
                                                    <StepInput
                                                        value={l.packSize}
                                                        onChange={(v) => updateLine(l.key, { packSize: v })}
                                                        ariaLabel="Pack size"
                                                    />
                                                </td>
                                                <td className="inv-lt-num" data-label="Packs">
                                                    <StepInput
                                                        value={l.packQty}
                                                        onChange={(v) => updateLine(l.key, { packQty: v })}
                                                        ariaLabel="Number of packs"
                                                    />
                                                </td>
                                                <td className="inv-lt-num inv-lt-total" data-label="= Units">
                                                    {l.qty > 0 ? `${fmt(l.required)}${unit ? ` ${unit}` : ''}` : '—'}
                                                </td>
                                                <td
                                                    className={`inv-lt-num${l.overdraw ? ' inv-lt-warn' : ''}`}
                                                    data-label="Available"
                                                >
                                                    {l.materialId ? fmt(l.available) : '—'}
                                                </td>
                                                <td className="inv-lt-num inv-lt-rate" data-label="Rate (₹)">
                                                    {!l.materialId ? (
                                                        '—'
                                                    ) : l.catalogRate != null ? (
                                                        <span title={`Catalog rate per ${unit}`}>{fmtMoney(l.catalogRate)}</span>
                                                    ) : (
                                                        <input
                                                            className="inv-lt-rate-input"
                                                            type="number"
                                                            min="0"
                                                            step="0.01"
                                                            inputMode="decimal"
                                                            value={l.rate ?? ''}
                                                            onChange={(e) => updateLine(l.key, { rate: e.target.value })}
                                                            placeholder="Add rate"
                                                            aria-label={`Rate per ${unit || 'unit'} (saved to the catalog)`}
                                                            title="No rate in the catalog yet. A rate entered here is saved to the catalog for future dispatches."
                                                        />
                                                    )}
                                                    {l.amount != null && l.qty > 0 && (
                                                        <span className="inv-lt-sub">₹{fmtMoney(l.amount)}</span>
                                                    )}
                                                </td>
                                                <td className="inv-lt-photo" data-label="Photo">
                                                    <LinePhoto
                                                        url={l.photoUrl}
                                                        uploading={l.uploading}
                                                        onPick={(f) => onPickPhoto(l.key, f)}
                                                        onClear={() => updateLine(l.key, { photoUrl: '' })}
                                                    />
                                                </td>
                                                <td className="inv-lt-x" data-label="">
                                                    <button
                                                        type="button"
                                                        className="inv-line-remove"
                                                        onClick={() => removeLine(l.key)}
                                                        disabled={lines.length === 1}
                                                        aria-label="Remove line"
                                                    >
                                                        ×
                                                    </button>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                        <button type="button" className="inv-line-add" onClick={addLine}>
                            + Add material
                        </button>
                    </div>
                </form>
            </section>

            <MovementDocket
                formId="inv-dispatch-form"
                heading="Dispatch docket"
                sign="−"
                total={totalOut}
                ready={validLines.length > 0}
                warn={anyOverdraw}
                facts={[
                    ['From', source ? source.name : '—'],
                    ['To', isAllBus ? `All BUs & labs (${fmt(destCount)})` : dest ? dest.name : '—', 'inv-docket-strong'],
                    ['Date', fmtDateInput(occurredOn)],
                    ...(isAllBus && destCount > 1
                        ? [['Per destination', `${fmt(validLines.reduce((s, l) => s + l.qty, 0))} units`]]
                        : []),
                    ['With photo', `${fmt(validLines.filter((l) => l.photoUrl).length)} of ${fmt(validLines.length)}`],
                    ...(pricedLines.length
                        ? [[
                              'Value',
                              `₹${fmtMoney(totalValue)}${
                                  pricedLines.length < validLines.length
                                      ? ` · ${fmt(validLines.length - pricedLines.length)} without a rate`
                                      : ''
                              }`
                          ]]
                        : [])
                ]}
                lines={validLines.map((l) => {
                    const m = matById.get(l.materialId);
                    return {
                        key: l.key,
                        name: m ? m.name : '—',
                        qty: l.required,
                        unit: m ? m.base_unit : '',
                        warn: l.overdraw
                    };
                })}
                note={
                    anyOverdraw
                        ? `Lines marked in amber exceed recorded stock at ${source ? source.name : 'the source'}${
                              isAllBus && destCount > 1 ? ` across ${fmt(destCount)} destinations` : ''
                          }. Dispatching takes it negative — right for stock that was never recorded on receipt.`
                        : null
                }
                err={err}
                disabled={busy || anyUploading || !validLines.length || (isAllBus && allBuEstimate === 0)}
                label={busy ? 'Dispatching…' : anyUploading ? 'Uploading photo…' : isAllBus ? 'Review dispatch to all BUs/labs' : 'Record dispatch'}
                review={
                    isAllBus && reviewingAllBus && !busy
                        ? {
                              title: `Send to all ${fmt(destCount)} business units and labs?`,
                              confirmLabel: `Dispatch to ${fmt(destCount)} sites`,
                              onCancel: () => setReviewingAllBus(false),
                              body: (
                                  <>
                                      <p className="inv-docket-review-text">
                                          Every line below goes to each site:{' '}
                                          <strong>{fmt(validLines.reduce((s, l) => s + l.qty, 0))} units per site</strong>,{' '}
                                          <strong>{fmt(totalOut)} units</strong> out of {source ? source.name : 'the source'} in
                                          all, as {fmt(validLines.length * destCount)} ledger entries.
                                      </p>
                                      {buLabDestinations.length > 0 && (
                                          <details className="inv-docket-review-sites">
                                              <summary>See the {fmt(buLabDestinations.length)} sites</summary>
                                              <p>{buLabDestinations.map((l) => l.name).join(', ')}</p>
                                          </details>
                                      )}
                                  </>
                              )
                          }
                        : null
                }
            />
        </div>
            <RecentMovements
                kind="dispatch"
                title="Recent dispatches"
                fetchMovements={fetchMovements}
                tick={recentTick}
                showRecorded={showRecorded}
            />
        </>
    );
}

// -- Stock count (admin) -----------------------------------------------------
//
// Walk one site's shelves: type what is physically there and the ledger is set
// to exactly that with adjustment entries (one up or down per material). The
// difference column is what will be written, against the ledger's own figure.

function countTarget(raw) {
    const s = String(raw ?? '').trim();
    if (s === '') return null;
    const n = Number(s.replace(/,/g, ''));
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : NaN;
}

function CountView({ inventory, onDone }) {
    const { materials, locations, balances, createMovementsBatch, createMovement, reload, createLocation } = inventory;
    const activeMaterials = useMemo(() => materials.filter((m) => m.active), [materials]);
    const activeLocations = useMemo(() => locations.filter((l) => l.active), [locations]);
    const stores = activeLocations.filter((l) => l.kind === 'store');
    const sites = activeLocations.filter((l) => l.kind !== 'store');

    const [locationId, setLocationId] = useState('');
    const [counts, setCounts] = useState({});
    const [zeroRest, setZeroRest] = useState(false);
    const [showAll, setShowAll] = useState(false);
    const [query, setQuery] = useState('');
    const [occurredOn, setOccurredOn] = useState(todayDateInput);
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);

    useEffect(() => {
        if (!locationId && stores.length) setLocationId(stores[0].id);
    }, [locationId, stores]);
    useEffect(() => {
        setCounts({});
        setZeroRest(false);
        setErr(null);
    }, [locationId]);

    // The ledger's own balance (can be below zero), not the floored display.
    const rawAt = useMemo(() => {
        const m = new Map();
        for (const b of balances) if (b.location_id === locationId) m.set(b.material_id, Number(b.on_hand) || 0);
        return m;
    }, [balances, locationId]);
    const site = activeLocations.find((l) => l.id === locationId) || null;

    const rows = useMemo(() => {
        const q = query.trim().toLowerCase();
        return activeMaterials
            .filter((m) => showAll || (rawAt.get(m.id) || 0) !== 0 || counts[m.id] != null)
            .filter((m) => !q || m.name.toLowerCase().includes(q));
    }, [activeMaterials, rawAt, showAll, query, counts]);

    // Every adjustment the count implies, typed rows first, then (optionally)
    // zeroing whatever still shows stock and was not counted.
    const plan = useMemo(() => {
        const out = [];
        for (const m of activeMaterials) {
            const raw = rawAt.get(m.id) || 0;
            const typed = countTarget(counts[m.id]);
            let target = null;
            if (typed != null) target = typed;
            else if (zeroRest && raw > 0) target = 0;
            if (target == null || Number.isNaN(target)) continue;
            const delta = target - raw;
            if (delta !== 0) out.push({ m, raw, target, delta, zeroed: typed == null });
        }
        return out;
    }, [activeMaterials, rawAt, counts, zeroRest]);
    const invalid = Object.entries(counts).some(([, v]) => Number.isNaN(countTarget(v)));
    const upQty = plan.filter((p) => p.delta > 0).reduce((s, p) => s + p.delta, 0);
    const downQty = plan.filter((p) => p.delta < 0).reduce((s, p) => s - p.delta, 0);
    const zeroedCount = plan.filter((p) => p.zeroed).length;

    async function postSide(side, items, header) {
        if (!items.length) return [];
        const loc = side === 'up' ? { to_location_id: locationId } : { from_location_id: locationId };
        try {
            const r = await createMovementsBatch({
                kind: 'adjustment',
                ...loc,
                ...header,
                lines: items.map((p) => ({ material_id: p.m.id, qty_base: Math.abs(p.delta) }))
            });
            return (r.movements || []).map((x) => x.id);
        } catch (e) {
            // An API from before batch adjustments: post them one at a time.
            if (!/kind must be receipt or dispatch/i.test(String(e.message || ''))) throw e;
            const ids = [];
            for (const p of items) {
                const r = await createMovement({
                    kind: 'adjustment',
                    ...loc,
                    ...header,
                    material_id: p.m.id,
                    qty_base: Math.abs(p.delta)
                });
                const mv = r && (r.movement || r);
                if (mv && mv.id) ids.push(mv.id);
            }
            return ids;
        }
    }

    async function onSubmit(e) {
        e.preventDefault();
        setErr(null);
        if (!site) return setErr('Pick the site you counted.');
        if (invalid) return setErr('Counts must be whole numbers, 0 or more.');
        if (!plan.length) return setErr('Nothing to change: every count matches the ledger.');
        setBusy(true);
        const header = {
            reference: `Stock count ${occurredOn}`,
            note: note.trim() || `${site.name} set to physical count`,
            occurred_at: dateInputToIso(occurredOn)
        };
        try {
            const ids = [
                ...(await postSide('up', plan.filter((p) => p.delta > 0), header)),
                ...(await postSide('down', plan.filter((p) => p.delta < 0), header))
            ];
            await reload();
            onDone(`${site.name}: ${fmt(plan.length)} material${plan.length === 1 ? '' : 's'} set to the count (${fmt(ids.length)} adjustment${ids.length === 1 ? '' : 's'}).`, {
                undoIds: ids
            });
            setCounts({});
            setZeroRest(false);
            setNote('');
        } catch (e2) {
            setErr(`${String(e2.message || e2)}. Anything saved before the error is in the Ledger under “${header.reference}”.`);
            await reload();
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className="inv-form-layout">
            <section className="inv-panel inv-count">
                <SectionHead
                    title="Stock count"
                    caption="Type what is physically at the site. Saving sets the ledger to exactly that, as adjustment entries."
                />
                <form id="inv-count-form" className="inv-order-form" onSubmit={onSubmit} onKeyDown={submitOnCtrlEnter}>
                    <div className="inv-count-head">
                        <label className="inv-field">
                            <span>Site</span>
                            <LocationCombobox
                                value={locationId}
                                onChange={setLocationId}
                                locations={activeLocations}
                                groups={[
                                    { label: 'Stores & warehouses', items: stores },
                                    { label: 'Business units & labs', items: sites }
                                ]}
                                allowCreate={false}
                                createLocation={createLocation}
                            />
                        </label>
                        <label className="inv-field">
                            <span>Counted on</span>
                            <input type="date" value={occurredOn} max={todayDateInput()} onChange={(e) => setOccurredOn(e.target.value)} />
                        </label>
                        <label className="inv-field inv-count-note">
                            <span>Note</span>
                            <input value={note} placeholder={site ? `${site.name} set to physical count` : 'Optional'} onChange={(e) => setNote(e.target.value)} />
                        </label>
                    </div>

                    <div className="inv-count-tools">
                        <input
                            type="search"
                            className="inv-search"
                            placeholder="Filter materials…"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                        />
                        <label className="inv-toggle">
                            <input type="checkbox" className="inv-toggle-input" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
                            <span className="inv-toggle-track" aria-hidden="true"><span className="inv-toggle-thumb" /></span>
                            <span className="inv-toggle-label">Show every material</span>
                        </label>
                        <label className="inv-toggle">
                            <input type="checkbox" className="inv-toggle-input" checked={zeroRest} onChange={(e) => setZeroRest(e.target.checked)} />
                            <span className="inv-toggle-track" aria-hidden="true"><span className="inv-toggle-thumb" /></span>
                            <span className="inv-toggle-label">Set anything I didn’t count to 0</span>
                        </label>
                    </div>

                    <div className="inv-table-wrap">
                        <table className="inv-table inv-count-table">
                            <thead>
                                <tr>
                                    <th>Material</th>
                                    <th className="num">On record</th>
                                    <th className="num">Counted</th>
                                    <th className="num">Change</th>
                                </tr>
                            </thead>
                            <tbody>
                                {rows.map((m) => {
                                    const raw = rawAt.get(m.id) || 0;
                                    const p = plan.find((x) => x.m.id === m.id);
                                    const bad = Number.isNaN(countTarget(counts[m.id]));
                                    return (
                                        <tr key={m.id} className={p ? 'has-change' : undefined}>
                                            <td data-label="Material">
                                                <span className="inv-mat-name">{m.name}</span>
                                                <span className="inv-unit">{m.base_unit}</span>
                                            </td>
                                            <td className="num" data-label="On record">
                                                {fmt(Math.max(0, raw))}
                                                {raw < 0 && (
                                                    <span className="inv-count-neg" title="The ledger is below zero here; saving a count sets it to exactly your figure.">
                                                        ledger below 0
                                                    </span>
                                                )}
                                            </td>
                                            <td className="num" data-label="Counted">
                                                <input
                                                    className="inv-count-input"
                                                    inputMode="numeric"
                                                    aria-label={`Counted ${m.name}`}
                                                    aria-invalid={bad ? 'true' : undefined}
                                                    placeholder={p && p.zeroed ? '0' : '—'}
                                                    value={counts[m.id] ?? ''}
                                                    onChange={(e) => {
                                                        const v = e.target.value;
                                                        setCounts((c) => {
                                                            const n = { ...c };
                                                            if (v === '') delete n[m.id];
                                                            else n[m.id] = v;
                                                            return n;
                                                        });
                                                    }}
                                                />
                                            </td>
                                            <td className={`num inv-count-delta${p ? (p.delta > 0 ? ' is-up' : ' is-down') : ''}`} data-label="Change">
                                                {p ? `${p.delta > 0 ? '+' : '−'}${fmt(Math.abs(p.delta))}` : '·'}
                                            </td>
                                        </tr>
                                    );
                                })}
                                {!rows.length && (
                                    <tr>
                                        <td colSpan={4} className="muted inv-nomatch">
                                            {query ? `No materials match “${query}”.` : 'Nothing on record here. Turn on “Show every material” to count new stock.'}
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </form>
            </section>

            <MovementDocket
                formId="inv-count-form"
                heading="Count docket"
                sign=""
                unitLabel={plan.length === 1 ? 'change' : 'changes'}
                total={plan.length}
                ready={plan.length > 0}
                warn={zeroedCount > 0}
                facts={[
                    ['Site', site ? site.name : '—', 'inv-docket-strong'],
                    ['Counted on', fmtDateInput(occurredOn)],
                    ['Up', `+${fmt(upQty)} units`],
                    ['Down', `−${fmt(downQty)} units`]
                ]}
                lines={plan.map((p) => ({
                    key: p.m.id,
                    name: `${p.m.name} → ${fmt(p.target)}`,
                    qty: p.delta,
                    unit: p.m.base_unit,
                    warn: p.zeroed
                }))}
                note={zeroedCount > 0 ? `${fmt(zeroedCount)} material${zeroedCount === 1 ? '' : 's'} you didn’t count will be set to 0 (marked in amber).` : null}
                err={err}
                disabled={busy || !plan.length || invalid}
                label={busy ? 'Saving count…' : plan.length ? `Record count (${fmt(plan.length)} change${plan.length === 1 ? '' : 's'})` : 'Record count'}
            />
        </div>
    );
}

// -- Consumption (super admin) ---------------------------------------------
//
// Units dispatched into each business unit / lab, by month. The list on the
// left ranks BUs by this month's draw; picking one opens a material × month
// grid with the monthly average, what the BU holds now, and how much to send
// ahead to cover a typical month.

const CONSUMPTION_WINDOWS = [6, 12];

function monthLabel(ym) {
    const [y, m] = ym.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'short', year: '2-digit' });
}

function pctChange(now, before) {
    if (!before) return null;
    return Math.round(((now - before) / before) * 100);
}

// Shape the flat (location, material, month) rows into per-BU series.
function buildConsumption(data, locations, matById) {
    if (!data) return null;
    const months = data.months || [];
    const idx = new Map(months.map((m, i) => [m, i]));
    const byLoc = new Map();
    const monthTotals = new Array(months.length).fill(0);
    const matThisMonth = new Map();
    const last = months.length - 1;

    for (const r of data.rows || []) {
        const mi = idx.get(r.month);
        if (mi == null) continue;
        const qty = Number(r.qty) || 0;
        let bu = byLoc.get(r.location_id);
        if (!bu) {
            bu = { id: r.location_id, series: new Array(months.length).fill(0), mats: new Map(), total: 0 };
            byLoc.set(r.location_id, bu);
        }
        bu.series[mi] += qty;
        bu.total += qty;
        let mat = bu.mats.get(r.material_id);
        if (!mat) {
            mat = { id: r.material_id, series: new Array(months.length).fill(0), total: 0 };
            bu.mats.set(r.material_id, mat);
        }
        mat.series[mi] += qty;
        mat.total += qty;
        monthTotals[mi] += qty;
        if (mi === last) matThisMonth.set(r.material_id, (matThisMonth.get(r.material_id) || 0) + qty);
    }

    // Average over the months since the BU's first dispatch in the window, so
    // a site that came online recently is not diluted by empty months.
    const avgOf = (series) => {
        const first = series.findIndex((v) => v > 0);
        if (first < 0) return 0;
        const span = series.length - first;
        return series.reduce((a, b) => a + b, 0) / span;
    };

    const bus = [];
    for (const l of locations) {
        if (l.kind !== 'business_unit' && l.kind !== 'lab') continue;
        const bu = byLoc.get(l.id);
        if (!bu && !l.active) continue;
        const series = bu ? bu.series : new Array(months.length).fill(0);
        const mats = bu
            ? [...bu.mats.values()]
                  .map((m) => ({ ...m, avg: avgOf(m.series), material: matById.get(m.id) || null }))
                  .sort((a, b) => b.total - a.total)
            : [];
        bus.push({
            loc: l,
            series,
            total: bu ? bu.total : 0,
            thisMonth: series[last] || 0,
            lastMonth: last > 0 ? series[last - 1] || 0 : 0,
            avg: avgOf(series),
            mats
        });
    }
    bus.sort((a, b) => b.thisMonth - a.thisMonth || b.total - a.total || a.loc.name.localeCompare(b.loc.name));

    let top = null;
    for (const [id, qty] of matThisMonth) if (!top || qty > top.qty) top = { id, qty };
    const active = bus.filter((b) => b.total > 0).length;

    return {
        months,
        bus,
        stats: {
            thisMonth: monthTotals[last] || 0,
            lastMonth: last > 0 ? monthTotals[last - 1] || 0 : 0,
            avg: avgOf(monthTotals),
            monthTotals,
            busThisMonth: bus.filter((b) => b.thisMonth > 0).length,
            // Same-days comparison from the API; absent on an older server.
            mtd: data.month_to_date || null,
            busActive: active,
            busAll: bus.length,
            topMaterial: top ? { qty: top.qty, material: matById.get(top.id) || null } : null
        }
    };
}

function Spark({ series, max }) {
    const peak = max || Math.max(1, ...series);
    const last = series.length - 1;
    return (
        <span className="inv-spark" aria-hidden="true">
            {series.map((v, i) => (
                <i
                    key={i}
                    className={i === last ? 'is-now' : ''}
                    style={{ height: `${v > 0 ? Math.max(8, Math.round((v / peak) * 100)) : 0}%` }}
                />
            ))}
        </span>
    );
}

function ConsumptionView({ inventory }) {
    const { materials, locations, balances, fetchConsumption } = inventory;
    // Twelve month columns only fit beside the site list on a wide screen;
    // narrower desktops open on six (12 is one click away).
    const [windowMonths, setWindowMonths] = useState(() =>
        typeof window !== 'undefined' && window.innerWidth < 1500 ? 6 : 12
    );
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [err, setErr] = useState(null);
    const [query, setQuery] = useState('');
    const [selectedId, setSelectedId] = useState(null);
    const balMap = useBalanceMap(balances);
    const matById = useMemo(() => new Map(materials.map((m) => [m.id, m])), [materials]);
    const detailRef = useRef(null);

    useEffect(() => {
        let alive = true;
        setLoading(true);
        fetchConsumption({ months: windowMonths })
            .then((j) => { if (alive) { setData(j); setErr(null); } })
            .catch((e) => { if (alive) setErr(String(e.message || e)); })
            .finally(() => { if (alive) setLoading(false); });
        return () => { alive = false; };
    }, [fetchConsumption, windowMonths]);

    const model = useMemo(() => buildConsumption(data, locations, matById), [data, locations, matById]);

    const shownBus = useMemo(() => {
        if (!model) return [];
        const q = query.trim().toLowerCase();
        if (!q) return model.bus;
        return model.bus.filter(
            (b) => b.loc.name.toLowerCase().includes(q) || (b.loc.bu_code || '').toLowerCase().includes(q)
        );
    }, [model, query]);

    const selected = useMemo(() => {
        if (!model) return null;
        return model.bus.find((b) => b.loc.id === selectedId) || model.bus.find((b) => b.total > 0) || model.bus[0] || null;
    }, [model, selectedId]);

    function pick(id) {
        setSelectedId(id);
        // On a phone the grid sits below the list; bring it into view.
        if (window.innerWidth <= 1100 && detailRef.current) {
            detailRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    }

    if (loading && !model) return <div className="inv-loading muted">Loading consumption…</div>;
    if (err) return <div className="results-error nexus-card">{err}</div>;
    if (!model) return null;

    const { months, stats } = model;
    // A month in progress is only compared with the same days of last month;
    // set against a whole month it always reads as a collapse.
    const mtd = stats.mtd;
    const change = mtd ? pctChange(mtd.this_qty, mtd.prev_qty) : null;
    const now = new Date();
    const dayOfMonth = mtd ? mtd.day : now.getDate();
    const daysInMonth = mtd ? mtd.days_in_month : new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const anyData = stats.busActive > 0;
    const sparkMax = Math.max(1, ...model.bus.map((b) => Math.max(...b.series)));

    return (
        <section className="inv-panel inv-cons">
            <SectionHead
                title="Consumption by business unit"
                caption={`Units dispatched into each BU or lab, by month · last ${windowMonths} months`}
            >
                <div className="inv-cons-windows" role="group" aria-label="Window">
                    {CONSUMPTION_WINDOWS.map((n) => (
                        <button
                            key={n}
                            type="button"
                            className={`chip chip-tool${windowMonths === n ? ' active' : ''}`}
                            onClick={() => setWindowMonths(n)}
                        >
                            {n} mo
                        </button>
                    ))}
                </div>
            </SectionHead>

            {!anyData ? (
                <EmptyState icon="out" title="No dispatches in this window">
                    Consumption is read from dispatches into business units and labs. Record a dispatch and it shows up here.
                </EmptyState>
            ) : (
                <>
                    <div className="inv-figures inv-figures--compact" aria-label="Consumption at a glance">
                        <div className="inv-figure">
                            <span className="inv-figure-num">{fmt(stats.thisMonth)}</span>
                            <span className="inv-figure-label">This month</span>
                            <span className="inv-figure-cap">
                                {change == null ? (
                                    `month to date · day ${dayOfMonth} of ${daysInMonth}`
                                ) : (
                                    <span
                                        className={change >= 0 ? 'inv-cons-up' : 'inv-cons-down'}
                                        title={`${fmt(mtd.this_qty)} so far against ${fmt(mtd.prev_qty)} by day ${mtd.day} last month`}
                                    >
                                        {change >= 0 ? '+' : ''}{change}% vs first {dayOfMonth} days of last month
                                    </span>
                                )}
                            </span>
                        </div>
                        <div className="inv-figure">
                            <span className="inv-figure-num">{fmt(stats.lastMonth)}</span>
                            <span className="inv-figure-label">Last month</span>
                            <span className="inv-figure-cap">{months.length > 1 ? monthLabel(months[months.length - 2]) : '—'}</span>
                        </div>
                        <div className="inv-figure">
                            <span className="inv-figure-num">{fmt(Math.round(stats.avg))}</span>
                            <span className="inv-figure-label">Avg per month</span>
                            <span className="inv-figure-cap"><Spark series={stats.monthTotals} /></span>
                        </div>
                        <div className="inv-figure">
                            <span className="inv-figure-num">{fmt(stats.busThisMonth)}<span className="inv-figure-of"> / {fmt(stats.busAll)}</span></span>
                            <span className="inv-figure-label">BUs supplied</span>
                            <span className="inv-figure-cap">this month · {fmt(stats.busActive)} active in window</span>
                        </div>
                        <div className="inv-figure">
                            <span className="inv-figure-num inv-figure-num--text">
                                {stats.topMaterial ? (stats.topMaterial.material ? stats.topMaterial.material.name : '—') : '—'}
                            </span>
                            <span className="inv-figure-label">Top material</span>
                            <span className="inv-figure-cap">
                                {stats.topMaterial
                                    ? `${fmt(stats.topMaterial.qty)} ${stats.topMaterial.material ? stats.topMaterial.material.base_unit : ''} this month`
                                    : 'nothing sent yet this month'}
                            </span>
                        </div>
                    </div>

                    <div className="inv-cons-layout">
                        <div className="inv-cons-list">
                            <div className="inv-cons-list-head">
                                <input
                                    type="search"
                                    className="inv-search"
                                    placeholder="Find a BU or lab"
                                    value={query}
                                    onChange={(e) => setQuery(e.target.value)}
                                    aria-label="Find a business unit"
                                />
                                <span className="inv-cons-count">{fmt(shownBus.length)} sites</span>
                            </div>
                            <div className="inv-table-wrap">
                                <table className="inv-table inv-cons-table">
                                    <thead>
                                        <tr>
                                            <th>Business unit</th>
                                            <th>Trend</th>
                                            <th className="num">This mo</th>
                                            <th className="num">Avg / mo</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {shownBus.map((b) => (
                                            <tr
                                                key={b.loc.id}
                                                className={`inv-cons-row${selected && selected.loc.id === b.loc.id ? ' is-selected' : ''}${b.total === 0 ? ' is-idle' : ''}`}
                                                onClick={() => pick(b.loc.id)}
                                                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(b.loc.id); } }}
                                                tabIndex={0}
                                                role="button"
                                                aria-pressed={selected && selected.loc.id === b.loc.id ? 'true' : 'false'}
                                            >
                                                <td className="inv-mat-cell inv-cons-name">
                                                    <span className={`inv-dot inv-dot-${kindDot(b.loc.kind)}`} />
                                                    {b.loc.name}
                                                    {!b.loc.active && <span className="inv-inactive-tag">inactive</span>}
                                                </td>
                                                <td className="inv-cons-spark"><Spark series={b.series} max={sparkMax} /></td>
                                                <td className={`num${b.thisMonth === 0 ? ' inv-zero' : ''}`}>{b.thisMonth === 0 ? '·' : fmt(b.thisMonth)}</td>
                                                <td className={`num${b.avg === 0 ? ' inv-zero' : ''}`}>{b.avg === 0 ? '·' : fmt(Math.round(b.avg))}</td>
                                            </tr>
                                        ))}
                                        {!shownBus.length && (
                                            <tr>
                                                <td colSpan={4} className="muted inv-nomatch">No site matches “{query}”.</td>
                                            </tr>
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        <div className="inv-cons-detail" ref={detailRef}>
                            {selected && (
                                <>
                                    <div className="inv-cons-detail-head">
                                        <div>
                                            <h3 className="inv-cons-detail-title">
                                                <span className={`inv-dot inv-dot-${kindDot(selected.loc.kind)}`} />
                                                {selected.loc.name}
                                            </h3>
                                            <p className="inv-cons-detail-cap">
                                                {selected.total > 0
                                                    ? `${fmt(selected.total)} units over ${windowMonths} months · avg ${fmt(Math.round(selected.avg))} / month since first dispatch`
                                                    : 'No dispatches to this site in the window'}
                                            </p>
                                        </div>
                                        <span className="inv-cons-legend">
                                            <b>Send ahead</b> = one month's average minus what the site holds now
                                        </span>
                                    </div>

                                    {selected.mats.length > 0 && (
                                        <div className="inv-table-wrap">
                                            <table className="inv-matrix inv-cons-grid">
                                                <thead>
                                                    <tr>
                                                        <th className="sticky-col">Material</th>
                                                        <th className="num inv-cons-send">Send ahead</th>
                                                        <th className="num">On hand</th>
                                                        <th className="num inv-cons-avg">Avg / mo</th>
                                                        {months.map((m, i) => (
                                                            <th
                                                                key={m}
                                                                className={`num${i === 0 ? ' inv-cons-m0' : ''}${i === months.length - 1 ? ' is-now' : ''}`}
                                                                title={monthLabel(m)}
                                                            >
                                                                {/* Short month; the year only where it changes, so 12 columns fit. */}
                                                                {new Date(`${m}-01T12:00:00`).toLocaleDateString(undefined, { month: 'short' })}
                                                                {(i === 0 || m.endsWith('-01')) && (
                                                                    <span className="inv-cons-year">{m.slice(0, 4)}</span>
                                                                )}
                                                            </th>
                                                        ))}
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {selected.mats.map((m) => {
                                                        const onHand = balMap.get(balanceKey(m.id, selected.loc.id)) || 0;
                                                        const send = Math.max(0, Math.ceil(m.avg - onHand));
                                                        return (
                                                            <tr key={m.id}>
                                                                <td className="sticky-col">
                                                                    <span className="inv-mat-name">{m.material ? m.material.name : m.id}</span>
                                                                    <span className="inv-unit">{m.material ? m.material.base_unit : ''}</span>
                                                                </td>
                                                                <td className={`num inv-cons-send${send > 0 ? ' is-due' : ' inv-zero'}`}>{send > 0 ? fmt(send) : '·'}</td>
                                                                <td className={`num${onHand === 0 ? ' inv-zero' : ''}`}>{onHand === 0 ? '·' : fmt(onHand)}</td>
                                                                <td className="num inv-cons-avg">{fmt(Math.round(m.avg))}</td>
                                                                {m.series.map((v, i) => (
                                                                    <td key={months[i]} className={`num${v === 0 ? ' inv-zero' : ''}${i === 0 ? ' inv-cons-m0' : ''}${i === months.length - 1 ? ' is-now' : ''}`}>
                                                                        {v === 0 ? '·' : fmt(v)}
                                                                    </td>
                                                                ))}
                                                            </tr>
                                                        );
                                                    })}
                                                </tbody>
                                                <tfoot>
                                                    <tr>
                                                        <td className="sticky-col">Total</td>
                                                        <td className="num" />
                                                        <td className="num" />
                                                        <td className="num inv-cons-avg">{fmt(Math.round(selected.avg))}</td>
                                                        {selected.series.map((v, i) => (
                                                            <td key={months[i]} className={`num${i === 0 ? ' inv-cons-m0' : ''}${i === months.length - 1 ? ' is-now' : ''}`}>{fmt(v)}</td>
                                                        ))}
                                                    </tr>
                                                </tfoot>
                                            </table>
                                        </div>
                                    )}
                                </>
                            )}
                        </div>
                    </div>
                </>
            )}
        </section>
    );
}

// -- Ledger ----------------------------------------------------------------

/**
 * Time of day for a ledger row. Movements entered through the forms carry a
 * calendar date only — the client stamps them at local noon so the day never
 * shifts across timezones — and printing "12:00" on every one of those rows
 * was noise dressed as data. Only a real clock time is shown.
 */
function fmtWhenTime(d) {
    if (d.getHours() === 12 && d.getMinutes() === 0 && d.getSeconds() === 0) return '';
    return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

// Wall-clock moment a row was keyed in — always date + time, never elided,
// since the point is to compare it against the movement's own date.
function fmtRecorded(d) {
    return `${d.toLocaleDateString()} ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

function shiftDateInput(days) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function monthStartDateInput() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

/** Local calendar date (YYYY-MM-DD) → ISO at local midnight, shifted by `dayOffset` days. */
function dateInputToIsoDayStart(dateStr, dayOffset = 0) {
    const [y, m, d] = String(dateStr).split('-').map(Number);
    if (!y || !m || !d) return null;
    return new Date(y, m - 1, d + dayOffset).toISOString();
}

// Quick date picks for the ledger. Each yields the from/to input values it
// represents so a custom pair that happens to match still lights the chip.
const LEDGER_RANGES = [
    { id: 'all', label: 'All time', build: () => ({ from: '', to: '' }) },
    { id: 'today', label: 'Today', build: () => ({ from: todayDateInput(), to: todayDateInput() }) },
    { id: '7d', label: '−7d', build: () => ({ from: shiftDateInput(-6), to: todayDateInput() }) },
    { id: '30d', label: '−30d', build: () => ({ from: shiftDateInput(-29), to: todayDateInput() }) },
    { id: 'month', label: 'This month', build: () => ({ from: monthStartDateInput(), to: todayDateInput() }) }
];

const LEDGER_EMPTY_FILTERS = {
    q: '',
    kind: '',
    materialId: '',
    locationId: '',
    // '' matches a movement's from *or* to leg; 'from' / 'to' pin it to one side.
    locationDir: '',
    vendorId: '',
    createdBy: '',
    from: '',
    to: '',
    hideVoided: false
};

// Which leg of a movement the location filter has to match.
const LEDGER_LOCATION_DIRS = [
    { value: '', label: 'From or to' },
    { value: 'from', label: 'From only' },
    { value: 'to', label: 'To only' }
];

const LEDGER_PAGE = 50;

// showRecorded (super admin only): under the movement's own date, also print
// when the row was actually keyed in and by whom, so a back-dated entry is
// visible as such.
function LedgerView({ inventory, canMove, showRecorded = false, onDone, initialFilters = null }) {
    const { materials, locations, vendors, fetchMovements, fetchMovementUsers, voidMovement, reload } = inventory;
    const [rows, setRows] = useState([]);
    // Authors of past movements, for the "recorded by" filter. Only fetched
    // when the recorder is shown at all, so nothing extra is requested for
    // roles that cannot see who keyed an entry in.
    const [movementUsers, setMovementUsers] = useState([]);
    const [cursor, setCursor] = useState(null);
    const [total, setTotal] = useState(0);
    // Starts true: the first fetch runs from an effect, and an empty ledger
    // must not flash "No movements yet" before it lands.
    const [loading, setLoading] = useState(true);
    const [err, setErr] = useState(null);
    const [filters, setFilters] = useState(() => ({ ...LEDGER_EMPTY_FILTERS, ...(initialFilters || {}) }));
    // The search box updates on every keystroke; the query we actually send
    // trails it so a fast typist doesn't fire a request per character.
    const [search, setSearch] = useState('');

    useEffect(() => {
        const t = setTimeout(() => {
            setFilters((f) => (f.q === search.trim() ? f : { ...f, q: search.trim() }));
        }, 250);
        return () => clearTimeout(t);
    }, [search]);

    const setFilter = useCallback((patch) => setFilters((f) => ({ ...f, ...patch })), []);

    const apiParams = useMemo(() => {
        const p = { limit: LEDGER_PAGE };
        if (filters.q) p.q = filters.q;
        if (filters.kind) p.kind = filters.kind;
        if (filters.materialId) p.material_id = filters.materialId;
        if (filters.locationId) p.location_id = filters.locationId;
        if (filters.locationId && filters.locationDir) p.location_dir = filters.locationDir;
        if (filters.vendorId) p.vendor_id = filters.vendorId;
        if (filters.createdBy) p.created_by = filters.createdBy;
        if (filters.from) p.from = dateInputToIsoDayStart(filters.from);
        // `to` is inclusive of the whole day, so send the next day's midnight.
        if (filters.to) p.to = dateInputToIsoDayStart(filters.to, 1);
        if (filters.hideVoided) p.voided = 'exclude';
        return p;
    }, [filters]);

    const load = useCallback(
        async (reset, beforeId) => {
            setLoading(true);
            setErr(null);
            try {
                const params = { ...apiParams };
                if (!reset && beforeId) params.before_id = beforeId;
                const j = await fetchMovements(params);
                const next = j.movements || [];
                setRows((prev) => (reset ? next : [...prev, ...next]));
                setCursor(j.next_cursor || null);
                setTotal(Number(j.total) || 0);
            } catch (e) {
                setErr(String(e.message || e));
            } finally {
                setLoading(false);
            }
        },
        [fetchMovements, apiParams]
    );

    useEffect(() => {
        setCursor(null);
        load(true);
    }, [load]);

    useEffect(() => {
        if (!showRecorded) return undefined;
        let cancelled = false;
        fetchMovementUsers()
            .then((u) => {
                if (!cancelled) setMovementUsers(u);
            })
            // The filter is a convenience; failing to list authors must not
            // take the ledger down with it.
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, [fetchMovementUsers, showRecorded]);

    const activeCount = Object.keys(LEDGER_EMPTY_FILTERS).filter((k) => filters[k] !== LEDGER_EMPTY_FILTERS[k]).length;

    const [filtersOpen, setFiltersOpen] = useState(false);
    const clearFilters = () => {
        setSearch('');
        setFilters(LEDGER_EMPTY_FILTERS);
    };

    const activeRange = LEDGER_RANGES.find((r) => {
        const t = r.build();
        return t.from === filters.from && t.to === filters.to;
    });

    // Every location that has ever appeared on a movement is a useful filter,
    // so inactive ones stay in the list; they just sit below the active set.
    const locationOptions = useMemo(
        () => [...locations].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name)),
        [locations]
    );

    // Voiding asks inside the row: confirm, then (only if the server says it
    // would overdraw a location) an explicit force step. No browser dialogs.
    const [voidState, setVoidState] = useState(null);
    async function doVoid(row, force = false) {
        setVoidState({ id: row.id, stage: 'busy' });
        try {
            await voidMovement(row.id, force ? { allow_negative: true } : {});
            setVoidState(null);
            await reload();
            await load(true);
            onDone(force ? 'Movement voided (forced).' : 'Movement voided.');
        } catch (e) {
            const msg = String(e.message || e);
            setVoidState(
                !force && msg.toLowerCase().includes('on hand')
                    ? { id: row.id, stage: 'force', msg }
                    : { id: row.id, stage: 'error', msg }
            );
        }
    }

    const caption = loading && !rows.length
        ? 'Loading…'
        : total
          ? `${fmt(rows.length)} of ${fmt(total)} movement${total === 1 ? '' : 's'}${activeCount ? ' match' : ''}`
          : activeCount
            ? 'No movements match these filters.'
            : 'Append-only. Voided rows stay in history but stop counting.';

    return (
        <section className="inv-panel">
            <SectionHead title="Movement ledger" caption={caption}>
                <input
                    className="inv-search inv-ledger-search"
                    type="search"
                    placeholder="Search material, reference, note, vendor, location…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    aria-label="Search movements"
                />
                {/* Phones: the filter block folds away so rows come first. */}
                <button
                    type="button"
                    className={`chip chip-tool inv-ledger-filter-toggle${activeCount ? ' active' : ''}`}
                    aria-expanded={filtersOpen ? 'true' : 'false'}
                    onClick={() => setFiltersOpen((o) => !o)}
                >
                    Filters{activeCount ? ` (${activeCount})` : ''} {filtersOpen ? '▴' : '▾'}
                </button>
                {activeCount > 0 && (
                    <button type="button" className="chip chip-tool" onClick={clearFilters}>
                        Clear {activeCount > 1 ? `(${activeCount})` : ''}
                    </button>
                )}
            </SectionHead>

            <div
                className={`inv-ledger-filters${filtersOpen ? '' : ' is-folded'}`}
                role="group"
                aria-label="Ledger filters"
            >
                <div className="inv-ledger-filter-row">
                    <select
                        className="inv-search inv-ledger-select"
                        value={filters.kind}
                        onChange={(e) => setFilter({ kind: e.target.value })}
                        aria-label="Filter by type"
                    >
                        <option value="">All types</option>
                        <option value="receipt">Receipt</option>
                        <option value="dispatch">Dispatch</option>
                        <option value="adjustment">Adjustment</option>
                    </select>
                    <select
                        className="inv-search inv-ledger-select"
                        value={filters.materialId}
                        onChange={(e) => setFilter({ materialId: e.target.value })}
                        aria-label="Filter by material"
                    >
                        <option value="">All materials</option>
                        {materials.map((m) => (
                            <option key={m.id} value={m.id}>{m.name}{m.active ? '' : ' (inactive)'}</option>
                        ))}
                    </select>
                    <select
                        className="inv-search inv-ledger-select"
                        value={filters.locationId}
                        onChange={(e) =>
                            setFilter({
                                locationId: e.target.value,
                                // A side with no location is meaningless, so
                                // clearing the location resets the direction.
                                ...(e.target.value ? null : { locationDir: '' })
                            })
                        }
                        aria-label="Filter by location"
                    >
                        <option value="">All locations</option>
                        {locationOptions.map((l) => (
                            <option key={l.id} value={l.id}>
                                {l.name} · {kindLabel(l.kind)}{l.active ? '' : ' (inactive)'}
                            </option>
                        ))}
                    </select>
                    <select
                        className="inv-search inv-ledger-select inv-ledger-dir"
                        value={filters.locationDir}
                        onChange={(e) => setFilter({ locationDir: e.target.value })}
                        disabled={!filters.locationId}
                        title={filters.locationId ? 'Which side of the movement that location is' : 'Pick a location first'}
                        aria-label="Match that location as origin, destination, or either"
                    >
                        {LEDGER_LOCATION_DIRS.map((d) => (
                            <option key={d.value || 'any'} value={d.value}>{d.label}</option>
                        ))}
                    </select>
                    <select
                        className="inv-search inv-ledger-select"
                        value={filters.vendorId}
                        onChange={(e) => setFilter({ vendorId: e.target.value })}
                        aria-label="Filter by vendor"
                    >
                        <option value="">All vendors</option>
                        {vendors.map((v) => (
                            <option key={v.id} value={v.id}>{v.name}{v.active ? '' : ' (inactive)'}</option>
                        ))}
                    </select>
                    {showRecorded && (
                        <select
                            className="inv-search inv-ledger-select"
                            value={filters.createdBy}
                            onChange={(e) => setFilter({ createdBy: e.target.value })}
                            aria-label="Filter by who recorded the entry"
                        >
                            <option value="">Recorded by anyone</option>
                            {movementUsers.map((u) => (
                                <option key={u.id} value={u.id}>{u.name} ({fmt(u.movements)})</option>
                            ))}
                        </select>
                    )}
                </div>
                <div className="inv-ledger-filter-row">
                    <div className="chip-row" role="group" aria-label="Date quick picks">
                        {LEDGER_RANGES.map((r) => (
                            <button
                                key={r.id}
                                type="button"
                                className="chip chip-tool"
                                aria-pressed={activeRange && activeRange.id === r.id ? 'true' : 'false'}
                                onClick={() => setFilter(r.build())}
                            >
                                {r.label}
                            </button>
                        ))}
                    </div>
                    <label className="inv-ledger-date">
                        <span>From</span>
                        <input
                            className="inv-search"
                            type="date"
                            value={filters.from}
                            max={filters.to || undefined}
                            onChange={(e) => setFilter({ from: e.target.value })}
                        />
                    </label>
                    <label className="inv-ledger-date">
                        <span>To</span>
                        <input
                            className="inv-search"
                            type="date"
                            value={filters.to}
                            min={filters.from || undefined}
                            onChange={(e) => setFilter({ to: e.target.value })}
                        />
                    </label>
                    <label className="inv-toggle">
                        <input
                            type="checkbox"
                            className="inv-toggle-input"
                            checked={filters.hideVoided}
                            onChange={(e) => setFilter({ hideVoided: e.target.checked })}
                        />
                        <span className="inv-toggle-track" aria-hidden="true">
                            <span className="inv-toggle-thumb" />
                        </span>
                        <span className="inv-toggle-label">Hide voided</span>
                    </label>
                </div>
            </div>

            {err && <div className="results-error nexus-card">{err}</div>}

            <div className="inv-table-wrap">
                <table className="inv-table inv-ledger-table">
                    <thead>
                        <tr>
                            <th>When</th>
                            <th>Type</th>
                            <th>Material</th>
                            <th>Movement</th>
                            <th className="num">Qty</th>
                            <th>Details</th>
                            {canMove && <th />}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((r) => {
                            const when = new Date(r.occurred_at);
                            return (
                                <tr key={r.id} className={r.voided_at ? 'inv-voided' : ''}>
                                    <td className="inv-when">
                                        <span className="inv-when-date">{when.toLocaleDateString()}</span>
                                        {fmtWhenTime(when) && <span className="inv-when-time">{fmtWhenTime(when)}</span>}
                                        {showRecorded && r.created_at && (
                                            <span
                                                className="inv-when-recorded"
                                                title="When this entry was actually recorded, and by whom"
                                            >
                                                rec {fmtRecorded(new Date(r.created_at))}
                                                {(r.created_by_name || r.created_by) && (
                                                    <> · {r.created_by_name || r.created_by}</>
                                                )}
                                            </span>
                                        )}
                                    </td>
                                    <td><span className={`inv-kbadge inv-k-${r.kind}`}>{r.kind}</span></td>
                                    <td className="inv-mat-cell">{r.material_name}</td>
                                    <td className="inv-route">
                                        {r.from_location_name || '—'}
                                        <span className="inv-arrow">→</span>
                                        {r.to_location_name || '—'}
                                    </td>
                                    <td className="num inv-qty">
                                        {fmt(r.qty_base)}<span className="inv-unit">{r.base_unit}</span>
                                    </td>
                                    <td className="muted small inv-details">
                                        {r.photo_path && (
                                            <a
                                                className="inv-ledger-thumb"
                                                href={apiUrl(r.photo_path)}
                                                target="_blank"
                                                rel="noreferrer"
                                                title="Open proof photo"
                                            >
                                                <img src={apiUrl(r.photo_path)} alt="proof" />
                                            </a>
                                        )}
                                        {(r.vendor_name || r.vendor) && <div>Vendor: {r.vendor_name || r.vendor}</div>}
                                        {r.reference && <div>Ref: {r.reference}</div>}
                                        {r.note && <div>{r.note}</div>}
                                        {r.voided_at && (
                                            <span className="inv-void-tag">
                                                voided {new Date(r.voided_at).toLocaleDateString()}
                                            </span>
                                        )}
                                        {!r.photo_path && !r.vendor_name && !r.vendor && !r.reference && !r.note && !r.voided_at && (
                                            <span className="inv-dash">·</span>
                                        )}
                                    </td>
                                    {canMove && (
                                        <td className="inv-row-actions">
                                            {!r.voided_at && r.kind === 'dispatch' && (!voidState || voidState.id !== r.id) && (
                                                <ChallanButton movementId={r.id} />
                                            )}
                                            {!r.voided_at && (!voidState || voidState.id !== r.id) && (
                                                <button
                                                    type="button"
                                                    className="chip chip-tool"
                                                    onClick={() => setVoidState({ id: r.id, stage: 'confirm' })}
                                                >
                                                    Void
                                                </button>
                                            )}
                                            {!r.voided_at && voidState && voidState.id === r.id && (
                                                <span className="inv-void-ask" role="alert">
                                                    {voidState.stage === 'confirm' && (
                                                        <span>Void this {r.kind}? It stays in history but stops counting.</span>
                                                    )}
                                                    {voidState.stage === 'busy' && <span>Voiding…</span>}
                                                    {(voidState.stage === 'force' || voidState.stage === 'error') && (
                                                        <span className="inv-void-msg">{voidState.msg}</span>
                                                    )}
                                                    {voidState.stage === 'confirm' && (
                                                        <button type="button" className="chip chip-tool chip-danger" onClick={() => doVoid(r)}>
                                                            Void
                                                        </button>
                                                    )}
                                                    {voidState.stage === 'force' && (
                                                        <button
                                                            type="button"
                                                            className="chip chip-tool chip-danger"
                                                            onClick={() => doVoid(r, true)}
                                                        >
                                                            Force void
                                                        </button>
                                                    )}
                                                    {voidState.stage !== 'busy' && (
                                                        <button type="button" className="chip chip-tool" onClick={() => setVoidState(null)}>
                                                            Keep
                                                        </button>
                                                    )}
                                                </span>
                                            )}
                                        </td>
                                    )}
                                </tr>
                            );
                        })}
                        {!rows.length && !loading && (
                            <tr>
                                <td colSpan={canMove ? 7 : 6}>
                                    {activeCount ? (
                                        <EmptyState
                                            icon="list"
                                            title="No matching movements"
                                            action={
                                                <button type="button" className="chip chip-tool" onClick={clearFilters}>
                                                    Clear filters
                                                </button>
                                            }
                                        >
                                            Try a wider date range or fewer filters.
                                        </EmptyState>
                                    ) : (
                                        <EmptyState icon="list" title="No movements yet">
                                            Recorded receipts and dispatches will appear here.
                                        </EmptyState>
                                    )}
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>

            {cursor && (
                <div className="inv-loadmore">
                    <button type="button" className="chip chip-tool" disabled={loading} onClick={() => load(false, cursor)}>
                        {loading ? 'Loading…' : `Load more (${fmt(total - rows.length)} left)`}
                    </button>
                </div>
            )}
        </section>
    );
}

// -- Vendors ---------------------------------------------------------------

function VendorMaterialPicker({ materials, selected, onToggle }) {
    if (!materials.length) {
        return <p className="muted small">No materials in the catalog yet. Add materials first to link them.</p>;
    }
    return (
        <div className="inv-vendor-picker chip-grid" role="group" aria-label="Materials supplied">
            {materials.map((m) => {
                const on = selected.has(m.id);
                return (
                    <button
                        key={m.id}
                        type="button"
                        className="chip"
                        aria-pressed={on ? 'true' : 'false'}
                        onClick={() => onToggle(m.id)}
                    >
                        {m.name}
                    </button>
                );
            })}
        </div>
    );
}

function VendorForm({ vendor, materials, onSubmit, onCancel, busy, err }) {
    const [name, setName] = useState(vendor ? vendor.name : '');
    const [contactPerson, setContactPerson] = useState(vendor ? vendor.contact_person || '' : '');
    const [phone, setPhone] = useState(vendor ? vendor.phone || '' : '');
    const [email, setEmail] = useState(vendor ? vendor.email || '' : '');
    const [address, setAddress] = useState(vendor ? vendor.address || '' : '');
    const [gst, setGst] = useState(vendor ? vendor.gst_number || '' : '');
    const [note, setNote] = useState(vendor ? vendor.note || '' : '');
    const [selected, setSelected] = useState(() => new Set(vendor ? vendor.material_ids || [] : []));

    const activeMaterials = materials.filter((m) => m.active);

    const toggle = useCallback((id) => {
        setSelected((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    }, []);

    function submit(e) {
        e.preventDefault();
        onSubmit({
            name: name.trim(),
            contact_person: contactPerson.trim() || undefined,
            phone: phone.trim() || undefined,
            email: email.trim() || undefined,
            address: address.trim() || undefined,
            gst_number: gst.trim() || undefined,
            note: note.trim() || undefined,
            material_ids: [...selected]
        });
    }

    return (
        <form className="inv-inline-form inv-vendor-form" onSubmit={submit}>
            <div className="inv-fs-grid">
                <label className="inv-field">
                    <span>Vendor name</span>
                    <input value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
                </label>
                <label className="inv-field">
                    <span>Contact person</span>
                    <input value={contactPerson} onChange={(e) => setContactPerson(e.target.value)} placeholder="Optional" />
                </label>
                <label className="inv-field">
                    <span>Mobile number</span>
                    <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Optional" />
                </label>
                <label className="inv-field">
                    <span>Email</span>
                    <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Optional" />
                </label>
                <label className="inv-field">
                    <span>GST number</span>
                    <input
                        value={gst}
                        onChange={(e) => setGst(e.target.value.toUpperCase())}
                        placeholder="Optional"
                    />
                </label>
                <label className="inv-field inv-field-wide">
                    <span>Address</span>
                    <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Optional" />
                </label>
                <label className="inv-field inv-field-wide">
                    <span>Note</span>
                    <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />
                </label>
            </div>
            <div className="inv-vendor-materials">
                <span className="inv-vendor-materials-label">Materials supplied ({selected.size})</span>
                <VendorMaterialPicker materials={activeMaterials} selected={selected} onToggle={toggle} />
            </div>
            {err && <p className="login-err">{err}</p>}
            <div className="form-actions">
                <button type="submit" className="btn-primary" disabled={busy}>
                    {busy ? 'Saving…' : vendor ? 'Save vendor' : 'Add vendor'}
                </button>
                <button type="button" className="chip chip-tool" onClick={onCancel} disabled={busy}>
                    Cancel
                </button>
            </div>
        </form>
    );
}

function VendorsView({ inventory, canManageCatalog, onDone }) {
    const { vendors, materials, createVendor, updateVendor, reload } = inventory;
    const [mode, setMode] = useState(null); // null | 'new' | vendorId being edited
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);

    const materialName = useMemo(() => {
        const map = new Map();
        for (const m of materials) map.set(m.id, m.name);
        return map;
    }, [materials]);

    const editing = typeof mode === 'string' && mode !== 'new' ? vendors.find((v) => v.id === mode) || null : null;

    async function handleSubmit(body) {
        setErr(null);
        if (!body.name) return setErr('Vendor name is required.');
        setBusy(true);
        try {
            if (mode === 'new') {
                await createVendor(body);
                onDone(`Onboarded vendor “${body.name}”.`);
            } else {
                await updateVendor(mode, body);
                onDone(`Updated vendor “${body.name}”.`);
            }
            await reload();
            setMode(null);
        } catch (e) {
            setErr(String(e.message || e));
        } finally {
            setBusy(false);
        }
    }

    async function toggleActive(v) {
        try {
            await updateVendor(v.id, { active: !v.active });
            await reload();
        } catch (e) {
            onDone(String(e.message || e));
        }
    }

    if (!canManageCatalog && !vendors.length) {
        return (
            <EmptyState icon="truck" title="No vendors yet">
                No suppliers have been onboarded. Ask an admin to add vendors.
            </EmptyState>
        );
    }

    return (
        <section className="inv-panel">
            <SectionHead title="Vendors" caption={`${fmt(vendors.length)} onboarded suppliers`}>
                {canManageCatalog && mode == null && (
                    <button type="button" className="btn-primary btn-sm" onClick={() => { setErr(null); setMode('new'); }}>
                        + New vendor
                    </button>
                )}
            </SectionHead>

            {canManageCatalog && mode === 'new' && (
                <VendorForm
                    materials={materials}
                    onSubmit={handleSubmit}
                    onCancel={() => setMode(null)}
                    busy={busy}
                    err={err}
                />
            )}

            {vendors.length ? (
                <div className="inv-table-wrap">
                    <table className="inv-table inv-vendors-table">
                        <thead>
                            <tr>
                                <th>Vendor</th>
                                <th>Contact</th>
                                <th>GST</th>
                                <th>Supplies</th>
                                {canManageCatalog && <th />}
                            </tr>
                        </thead>
                        <tbody>
                            {vendors.map((v) => (
                                <VendorRow
                                    key={v.id}
                                    vendor={v}
                                    materials={materials}
                                    materialName={materialName}
                                    canManageCatalog={canManageCatalog}
                                    isEditing={editing && editing.id === v.id}
                                    onEdit={() => { setErr(null); setMode(v.id); }}
                                    onCancel={() => setMode(null)}
                                    onToggle={() => toggleActive(v)}
                                    onSubmit={handleSubmit}
                                    busy={busy}
                                    err={err}
                                />
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : (
                <EmptyState icon="truck" title="No vendors yet" action={
                    canManageCatalog ? (
                        <button type="button" className="btn-primary" onClick={() => setMode('new')}>
                            Onboard your first vendor
                        </button>
                    ) : null
                }>
                    Vendors you buy stock from will appear here, and become selectable in the Receive tab.
                </EmptyState>
            )}
        </section>
    );
}

function VendorRow({ vendor, materials, materialName, canManageCatalog, isEditing, onEdit, onCancel, onToggle, onSubmit, busy, err }) {
    const v = vendor;
    const supplies = (v.material_ids || []).map((id) => materialName.get(id)).filter(Boolean);
    const colSpan = canManageCatalog ? 5 : 4;
    const SUPPLY_PREVIEW = 3;
    const supplyPreview = supplies.slice(0, SUPPLY_PREVIEW).join(', ');
    const supplyMore = supplies.length - SUPPLY_PREVIEW;

    if (isEditing) {
        return (
            <tr>
                <td colSpan={colSpan} className="inv-vendor-edit-cell">
                    <VendorForm
                        vendor={v}
                        materials={materials}
                        onSubmit={onSubmit}
                        onCancel={onCancel}
                        busy={busy}
                        err={err}
                    />
                </td>
            </tr>
        );
    }

    return (
        <tr className={v.active ? '' : 'inv-inactive'}>
            <td className="inv-mat-cell inv-vendor-name">
                {v.name}
                {!v.active && <span className="inv-inactive-tag">inactive</span>}
                {v.address && <span className="inv-vendor-addr">{v.address}</span>}
            </td>
            <td className="inv-vendor-contact">
                {v.contact_person || v.phone || v.email ? (
                    <>
                        {v.contact_person && <span>{v.contact_person}</span>}
                        {v.phone && <span className="inv-vendor-contact-line">{v.phone}</span>}
                        {v.email && <span className="inv-vendor-contact-line">{v.email}</span>}
                    </>
                ) : (
                    <span className="inv-dash">·</span>
                )}
            </td>
            <td className="inv-vendor-gst">{v.gst_number || <span className="inv-dash">·</span>}</td>
            <td className="inv-vendor-supplies" title={supplies.length ? supplies.join(', ') : undefined}>
                {supplies.length ? (
                    <>
                        {supplyPreview}
                        {supplyMore > 0 && <span className="inv-vendor-supplies-more"> +{supplyMore}</span>}
                    </>
                ) : (
                    <span className="inv-dash">·</span>
                )}
            </td>
            {canManageCatalog && (
                <td className="inv-row-actions">
                    <button type="button" className="chip chip-tool" onClick={onEdit}>Edit</button>
                    <button type="button" className="chip chip-tool" onClick={onToggle}>
                        {v.active ? 'Disable' : 'Enable'}
                    </button>
                </td>
            )}
        </tr>
    );
}

// -- Catalog (admin) -------------------------------------------------------

function CatalogView({ inventory, onDone, seeding, onSeed }) {
    const hasAny = inventory.materials.length > 0 || inventory.locations.length > 0;
    return (
        <>
            {!hasAny && (
                <div className="inv-banner inv-banner-soft">
                    <Icon name="box" />
                    <span>
                        Empty catalog.{' '}
                        <button type="button" className="inv-linkbtn" onClick={onSeed} disabled={seeding}>
                            {seeding ? 'setting up…' : 'Create the starter catalog'}
                        </button>{' '}
                        to add the standard materials list and a Central Store, or add items manually below.
                    </span>
                </div>
            )}
            <div className="inv-catalog">
                <MaterialsPanel inventory={inventory} onDone={onDone} />
                <LocationsPanel inventory={inventory} onDone={onDone} />
            </div>
        </>
    );
}

function MaterialsPanel({ inventory, onDone }) {
    const { materials, createMaterial, updateMaterial, reload } = inventory;
    const [open, setOpen] = useState(false);
    const [name, setName] = useState('');
    const [baseUnit, setBaseUnit] = useState('unit');
    const [packSize, setPackSize] = useState('1');
    const [reorder, setReorder] = useState('0');
    const [rate, setRate] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    const [query, setQuery] = useState('');
    const [editingReorder, setEditingReorder] = useState(null); // material id being edited inline
    const [editingRate, setEditingRate] = useState(null);

    const shown = useMemo(() => {
        const q = query.trim().toLowerCase();
        return q ? materials.filter((m) => m.name.toLowerCase().includes(q)) : materials;
    }, [materials, query]);

    async function onSubmit(e) {
        e.preventDefault();
        setErr(null);
        if (!name.trim()) return setErr('Name is required.');
        setBusy(true);
        try {
            await createMaterial({
                name: name.trim(),
                base_unit: baseUnit.trim() || 'unit',
                default_pack_size: Number(packSize) || 1,
                reorder_level: Number(reorder) || 0,
                rate: rate.trim() === '' ? null : Number(rate)
            });
            await reload();
            onDone(`Added material “${name.trim()}”.`);
            setName('');
            setBaseUnit('unit');
            setPackSize('1');
            setReorder('0');
            setRate('');
            setOpen(false);
        } catch (e2) {
            setErr(String(e2.message || e2));
        } finally {
            setBusy(false);
        }
    }

    async function toggleActive(m) {
        try {
            await updateMaterial(m.id, { active: !m.active });
            await reload();
        } catch (e) {
            onDone(String(e.message || e));
        }
    }

    // Reorder level edits inline in the row — a browser prompt interrupts a
    // task that needs neither a dialog nor protected focus.
    async function saveReorder(m, raw) {
        const val = Number(raw);
        if (!Number.isFinite(val) || val < 0) return 'Enter a number of 0 or more.';
        if (val === Number(m.reorder_level)) {
            setEditingReorder(null);
            return null;
        }
        try {
            await updateMaterial(m.id, { reorder_level: val });
            await reload();
            onDone(`Reorder level for ${m.name} set to ${fmt(val)}.`);
            setEditingReorder(null);
            return null;
        } catch (e) {
            return String(e.message || e);
        }
    }

    // Rate per base unit, printed on challans; blank clears it.
    async function saveRate(m, raw) {
        const blank = String(raw).trim() === '';
        const val = blank ? null : Number(raw);
        if (!blank && (!Number.isFinite(val) || val < 0)) return 'Enter a price of 0 or more, or leave it blank.';
        if (val === rateOf(m)) {
            setEditingRate(null);
            return null;
        }
        try {
            await updateMaterial(m.id, { rate: val });
            await reload();
            onDone(val == null ? `Cleared the rate for ${m.name}.` : `Rate for ${m.name} set to ₹${fmtMoney(val)} per ${m.base_unit}.`);
            setEditingRate(null);
            return null;
        } catch (e) {
            return String(e.message || e);
        }
    }

    const priced = materials.filter((m) => m.active && rateOf(m) != null).length;
    const caption =
        query.trim() && shown.length !== materials.length
            ? `${fmt(shown.length)} of ${fmt(materials.length)} materials match`
            : `${fmt(materials.length)} in catalog · ${fmt(materials.filter((m) => !m.active).length)} inactive · ${fmt(priced)} with a rate`;

    return (
        <section className="inv-panel">
            <SectionHead title="Materials" caption={caption}>
                <input
                    className="inv-search"
                    type="search"
                    placeholder="Filter materials…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    aria-label="Filter materials"
                />
                <button type="button" className="btn-primary btn-sm" onClick={() => setOpen((v) => !v)}>
                    {open ? 'Cancel' : '+ New material'}
                </button>
            </SectionHead>
            {open && (
                <form className="inv-inline-form" onSubmit={onSubmit}>
                    <div className="inv-fs-grid">
                        <label className="inv-field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} required autoFocus /></label>
                        <label className="inv-field"><span>Base unit</span><input value={baseUnit} onChange={(e) => setBaseUnit(e.target.value)} /></label>
                        <label className="inv-field"><span>Default pack size</span><input type="number" min="1" value={packSize} onChange={(e) => setPackSize(e.target.value)} /></label>
                        <label className="inv-field"><span>Reorder level</span><input type="number" min="0" value={reorder} onChange={(e) => setReorder(e.target.value)} /></label>
                        <label className="inv-field"><span>Rate (₹ per {baseUnit.trim() || 'unit'})</span><input type="number" min="0" step="0.01" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="Optional" /></label>
                    </div>
                    {err && <p className="login-err">{err}</p>}
                    <div className="form-actions">
                        <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Adding…' : 'Add material'}</button>
                    </div>
                </form>
            )}
            {materials.length ? (
                <div className="inv-table-wrap">
                    <table className="inv-table">
                        <thead>
                            <tr><th>Material</th><th className="num">Rate (₹)</th><th className="num">Reorder</th><th /></tr>
                        </thead>
                        <tbody>
                            {shown.map((m) => (
                                <tr key={m.id} className={m.active ? '' : 'inv-inactive'}>
                                    <td>
                                        <span className="inv-mat-name">
                                            {m.name}
                                            {!m.active && <span className="inv-inactive-tag">inactive</span>}
                                        </span>
                                        <span className="inv-unit">{m.base_unit}</span>
                                    </td>
                                    <td className="num inv-reorder-cell">
                                        {editingRate === m.id ? (
                                            <ReorderEditor
                                                initial={rateOf(m) ?? ''}
                                                step="0.01"
                                                label={`Rate per ${m.base_unit}`}
                                                onSave={(raw) => saveRate(m, raw)}
                                                onCancel={() => setEditingRate(null)}
                                            />
                                        ) : (
                                            <button
                                                type="button"
                                                className={`inv-cell-edit${rateOf(m) == null ? ' is-empty' : ''}`}
                                                onClick={() => {
                                                    setEditingRate(m.id);
                                                    setEditingReorder(null);
                                                }}
                                                aria-label={`${rateOf(m) != null ? 'Edit' : 'Set'} rate for ${m.name}`}
                                                title={rateOf(m) != null ? `₹${fmtMoney(rateOf(m))} per ${m.base_unit} · click to edit` : 'Set a rate'}
                                            >
                                                {rateOf(m) != null ? fmtMoney(rateOf(m)) : 'Set'}
                                            </button>
                                        )}
                                    </td>
                                    <td className="num inv-reorder-cell">
                                        {editingReorder === m.id ? (
                                            <ReorderEditor
                                                initial={m.reorder_level}
                                                onSave={(raw) => saveReorder(m, raw)}
                                                onCancel={() => setEditingReorder(null)}
                                            />
                                        ) : (
                                            <button
                                                type="button"
                                                className={`inv-cell-edit${m.reorder_level ? '' : ' is-empty'}`}
                                                onClick={() => {
                                                    setEditingReorder(m.id);
                                                    setEditingRate(null);
                                                }}
                                                aria-label={`${m.reorder_level ? 'Edit' : 'Set'} reorder level for ${m.name}`}
                                                title={m.reorder_level ? 'Click to edit' : 'Set a reorder level'}
                                            >
                                                {m.reorder_level ? fmt(m.reorder_level) : 'Set'}
                                            </button>
                                        )}
                                    </td>
                                    <td className="inv-row-actions">
                                        <button type="button" className="chip chip-tool" onClick={() => toggleActive(m)}>
                                            {m.active ? 'Disable' : 'Enable'}
                                        </button>
                                    </td>
                                </tr>
                            ))}
                            {!shown.length && (
                                <tr>
                                    <td colSpan={4} className="muted inv-nomatch">No materials match “{query}”.</td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
            ) : (
                <p className="muted small inv-panel-empty">No materials yet.</p>
            )}
        </section>
    );
}

/** Inline number editor (reorder level, rate): Enter saves, Escape cancels. */
function ReorderEditor({ initial, onSave, onCancel, step = '1', label = 'Reorder level' }) {
    const [val, setVal] = useState(String(initial ?? 0));
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    async function save() {
        setBusy(true);
        const e = await onSave(val);
        setBusy(false);
        if (e) setErr(e);
    }
    return (
        <span className="inv-reorder-editor">
            <input
                type="number"
                min="0"
                step={step}
                inputMode={step === '1' ? 'numeric' : 'decimal'}
                value={val}
                autoFocus
                aria-label={label}
                disabled={busy}
                onChange={(e) => setVal(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        save();
                    } else if (e.key === 'Escape') {
                        onCancel();
                    }
                }}
            />
            <button type="button" className="inv-reorder-btn is-save" onClick={save} disabled={busy} aria-label="Save" title="Save (Enter)">
                ✓
            </button>
            <button type="button" className="inv-reorder-btn" onClick={onCancel} disabled={busy} aria-label="Cancel" title="Cancel (Esc)">
                ✕
            </button>
            {err && <span className="inv-reorder-err">{err}</span>}
        </span>
    );
}

function LocationsPanel({ inventory, onDone }) {
    const { locations, createLocation, updateLocation, reload, fetchLabs } = inventory;
    const buOptions = useBuOptions();
    const [open, setOpen] = useState(false);
    const [name, setName] = useState('');
    const [kind, setKind] = useState('business_unit');
    const [buCode, setBuCode] = useState('');
    const [clientCode, setClientCode] = useState('');
    const [labs, setLabs] = useState([]);
    const [labsLoaded, setLabsLoaded] = useState(false);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState(null);
    const [query, setQuery] = useState('');

    const shown = useMemo(() => {
        const q = query.trim().toLowerCase();
        return q
            ? locations.filter(
                  (l) =>
                      l.name.toLowerCase().includes(q) ||
                      String(l.bu_code || '').toLowerCase().includes(q) ||
                      String(l.client_code || '').toLowerCase().includes(q)
              )
            : locations;
    }, [locations, query]);

    const storeCount = locations.filter((l) => l.kind === 'store').length;
    const caption =
        query.trim() && shown.length !== locations.length
            ? `${fmt(shown.length)} of ${fmt(locations.length)} locations match`
            : `${fmt(storeCount)} ${storeCount === 1 ? 'store' : 'stores'}, ${fmt(locations.length - storeCount)} BUs and labs · ${fmt(
                  locations.filter((l) => !l.active).length
              )} inactive`;

    useEffect(() => {
        if (kind !== 'lab' || labsLoaded) return;
        let cancelled = false;
        fetchLabs()
            .then((r) => { if (!cancelled) { setLabs(r); setLabsLoaded(true); } })
            .catch(() => setLabsLoaded(true));
        return () => { cancelled = true; };
    }, [kind, labsLoaded, fetchLabs]);

    async function onSubmit(e) {
        e.preventDefault();
        setErr(null);
        if (!name.trim()) return setErr('Name is required.');
        setBusy(true);
        try {
            await createLocation({
                name: name.trim(),
                kind,
                bu_code: kind === 'business_unit' ? buCode || undefined : undefined,
                client_code: kind === 'lab' ? clientCode || undefined : undefined
            });
            await reload();
            onDone(`Added location “${name.trim()}”.`);
            setName('');
            setBuCode('');
            setClientCode('');
            setOpen(false);
        } catch (e2) {
            setErr(String(e2.message || e2));
        } finally {
            setBusy(false);
        }
    }

    async function toggleActive(l) {
        try {
            await updateLocation(l.id, { active: !l.active });
            await reload();
        } catch (e) {
            onDone(String(e.message || e));
        }
    }

    return (
        <section className="inv-panel">
            <SectionHead title="Locations" caption={caption}>
                <input
                    className="inv-search"
                    type="search"
                    placeholder="Filter by name or code…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    aria-label="Filter locations"
                />
                <button type="button" className="btn-primary btn-sm" onClick={() => setOpen((v) => !v)}>
                    {open ? 'Cancel' : '+ New location'}
                </button>
            </SectionHead>
            {open && (
                <form className="inv-inline-form" onSubmit={onSubmit}>
                    <div className="inv-fs-grid">
                        <label className="inv-field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} required autoFocus /></label>
                        <label className="inv-field">
                            <span>Kind</span>
                            <select value={kind} onChange={(e) => setKind(e.target.value)}>
                                <option value="store">Central store</option>
                                <option value="business_unit">Business unit</option>
                                <option value="lab">Lab (MCC code)</option>
                            </select>
                        </label>
                        {kind === 'business_unit' && (
                            <label className="inv-field">
                                <span>Business unit</span>
                                <select
                                    value={buCode}
                                    onChange={(e) => {
                                        const opt = buOptions.options.find((o) => o.id === e.target.value);
                                        setBuCode(e.target.value);
                                        if (opt && !name.trim()) setName(opt.label);
                                    }}
                                >
                                    <option value="">— optional link —</option>
                                    {buOptions.options.map((o) => (
                                        <option key={o.id} value={o.id}>{o.label}</option>
                                    ))}
                                </select>
                            </label>
                        )}
                        {kind === 'lab' && (
                            <label className="inv-field">
                                <span>Lab / MCC code</span>
                                <select
                                    value={clientCode}
                                    onChange={(e) => {
                                        const lab = labs.find((l) => l.code === e.target.value);
                                        setClientCode(e.target.value);
                                        if (lab && !name.trim()) setName(lab.name || lab.code);
                                    }}
                                >
                                    <option value="">{labsLoaded ? '— optional link —' : 'Loading…'}</option>
                                    {labs.map((l) => (
                                        <option key={l.code} value={l.code}>{l.code} · {l.name || 'Unnamed'}</option>
                                    ))}
                                </select>
                            </label>
                        )}
                    </div>
                    {err && <p className="login-err">{err}</p>}
                    <div className="form-actions">
                        <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Adding…' : 'Add location'}</button>
                    </div>
                </form>
            )}
            {locations.length ? (
                <div className="inv-table-wrap">
                    <table className="inv-table">
                        <thead>
                            <tr><th>Name</th><th>Kind</th><th>Link</th><th /></tr>
                        </thead>
                        <tbody>
                            {shown.map((l) => (
                                <tr key={l.id} className={l.active ? '' : 'inv-inactive'}>
                                    <td className="inv-mat-cell">
                                        {l.name}
                                        {!l.active && <span className="inv-inactive-tag">inactive</span>}
                                    </td>
                                    <td>
                                        <span className={`inv-badge inv-badge-${kindDot(l.kind)}`}>
                                            {kindLabel(l.kind)}
                                        </span>
                                    </td>
                                    <td className="muted small">{l.bu_code || l.client_code || '·'}</td>
                                    <td className="inv-row-actions">
                                        {l.kind !== 'store' && (
                                            <button type="button" className="chip chip-tool" onClick={() => toggleActive(l)}>
                                                {l.active ? 'Disable' : 'Enable'}
                                            </button>
                                        )}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : (
                <p className="muted small inv-panel-empty">No locations yet.</p>
            )}
        </section>
    );
}

function ReadOnlyNotice() {
    return (
        <EmptyState icon="warn" title="Read-only access">
            You can view inventory but not record movements. Ask an admin or operator to make changes.
        </EmptyState>
    );
}
