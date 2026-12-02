import { requestText } from "../utils/requestText";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Building2, CheckCircle2, Clock, Copy, Eye, LogIn, Mail, MonitorSmartphone, PencilLine, Plus, Power, Search, Trash2, UserPlus, X } from "lucide-react";
import { format } from "date-fns";
import { tr } from "date-fns/locale";

import { setDemoTenantContext, supabase } from "../supabaseClient";
import { cn } from "../utils/cn";
import { CORE_MODULES, ENTERPRISE_MODULES, PRO_MODULES, SOLO_MODULES } from "../context/AuthContext";
import { useRole } from "../context/RoleContext";
import ImpersonationModal from "../components/ImpersonationModal";
import CompanyAccessManager from "../components/CompanyAccessManager";
import { formatTrialDateTR, isSpecialAccessActive } from "../utils/trialLicense";
import { type CompanyAdmin, copyText, isMissingRpcError, listCompanyIdentities } from "../utils/superAdminAccess";
import AssignUserToCompanyModal from "../components/AssignUserToCompanyModal";
import { PRODUCT_IMPORT_FLAG } from "../constants/featureFlags";

type CompanyStats = {
    id: string;
    name: string;
    email: string | null;
    subscription_plan: string;
    plan_status: "active" | "trial" | "expired" | "suspended" | string;
    is_active: boolean;
    read_only: boolean;
    trial_started_at: string | null;
    trial_end: string | null;
    user_count: number;
    open_tickets: number;
    last_error_at: string | null;
    app_version: string;
    enabled_modules: string[];
    enabled_roles: string[];
    package_code: string;
    max_devices: number;
    active_device_count: number;
    is_pilot: boolean;
    pilot_until: string | null;
    /** null = yönetici listesi alınamadı (026 uygulanmamış olabilir). */
    admins: CompanyAdmin[] | null;
};

type CompanyDevice = {
    id: string;
    company_id: string;
    device_id: string;
    device_name: string | null;
    user_agent: string | null;
    browser_name: string | null;
    os_name: string | null;
    ip_address: string | null;
    first_seen_at: string | null;
    last_seen_at: string | null;
    is_active: boolean | null;
};

type DeviceLimitRequest = {
    id: string;
    company_id: string;
    user_id: string | null;
    title: string | null;
    status: string | null;
    created_at: string;
    support_metadata?: {
        kind?: string;
        requested_device_id?: string;
        device_name?: string;
        user_agent?: string;
    } | null;
    profile?: { full_name: string | null } | null;
};

type CompanyMemberIdentity = {
    user_id: string;
    email: string | null;
    full_name: string | null;
    role: string;
    is_active: boolean;
};

type AccountSearchResult = {
    user_id: string;
    email: string;
    full_name: string | null;
    email_confirmed_at: string | null;
    profile_role: string | null;
    is_active: boolean | null;
    memberships: Array<{ company_id: string; company_name: string; role: string; is_active: boolean }>;
};

const planLabels: Record<string, string> = {
    starter: "Başlangıç",
    solo: "Solo Perdeci",
    pro: "Profesyonel",
    enterprise: "Kurumsal",
};

const moduleLabels: Record<string, string> = {
    product_import: "Excel ürün aktarımı",
    admin: "Yönetici",
    measurements: "Ölçü",
    orders: "Sipariş",
    suppliers: "Tedarikçi",
    installation: "Montaj",
    accounting: "Muhasebe",
    collections: "Tahsilatlar",
    staff: "Personel",
    vehicles: "Araç Takibi",
    commissions: "Prim Sistemi",
    warehouse: "Depo",
    catalogs: "Kartela",
    reports: "Raporlar",
    expenses: "Giderler",
    profit: "Kar",
    customers: "Müşteriler",
    appointments: "Randevular",
    branches: "Şubeler",
};

const editableModules = ["admin", "measurements", "orders", "suppliers", "installation", "accounting", "collections", "staff", "vehicles", "commissions", "warehouse", "catalogs", "reports", "expenses", "profit", "customers", "appointments", "branches", PRODUCT_IMPORT_FLAG];

// Firma bazli coklu-rol capability'si. super_admin BURADA ASLA yer almaz --
// bu, o firmaya lisanslanan tenant rollerinin listesidir, gercek kimlik degil.
const roleLabels: Record<string, string> = {
    admin: "Yönetici",
    accountant: "Muhasebe",
    installer: "Saha Personeli",
};
const editableRoles = ["admin", "accountant", "installer"];

function modulesForPlan(plan: string) {
    if (plan === "solo") return SOLO_MODULES;
    if (plan === "pro") return PRO_MODULES;
    if (plan === "enterprise" || plan === "lifetime") return ENTERPRISE_MODULES;
    return CORE_MODULES;
}

function defaultDeviceLimit(plan: string) {
    const normalized = String(plan || "").toLowerCase();
    if (normalized === "solo" || normalized === "solo_perdeci" || normalized === "starter") return 1;
    if (normalized === "pro" || normalized === "professional" || normalized === "yonetici") return 3;
    return 3;
}

export default function SuperAdminCompanies() {
    const nav = useNavigate();
    const { effectiveRole, setViewingRoleAndUser } = useRole();
    const [pendingImpersonationRedirect, setPendingImpersonationRedirect] = useState(false);
    const [pendingDemoNav, setPendingDemoNav] = useState<{ role: "admin" | "accountant" | "installer"; target: string } | null>(null);
    const [companies, setCompanies] = useState<CompanyStats[]>([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState("");
    const [savingId, setSavingId] = useState<string | null>(null);
    const [expandedCompanyId, setExpandedCompanyId] = useState<string | null>(null);
    const [devicesByCompany, setDevicesByCompany] = useState<Record<string, CompanyDevice[]>>({});
    const [requestsByCompany, setRequestsByCompany] = useState<Record<string, DeviceLimitRequest[]>>({});
    const [deviceLimitInputs, setDeviceLimitInputs] = useState<Record<string, string>>({});
    const [impersonationModal, setImpersonationModal] = useState<{ isOpen: boolean; companyId: string; companyName: string }>({ isOpen: false, companyId: "", companyName: "" });

    // Modals
    const [addModalOpen, setAddModalOpen] = useState(false);
    const [assignModalOpen, setAssignModalOpen] = useState(false);
    const [newCompanyForm, setNewCompanyForm] = useState({
        name: "",
        package_code: "solo",
        plan_status: "trial",
        trial_days: 30,
        max_devices: 3,
        read_only: false,
    });

    const [editingCompany, setEditingCompany] = useState<CompanyStats | null>(null);
    const [accessTarget, setAccessTarget] = useState<{ id: string; name: string } | null>(null);
    const [identityNote, setIdentityNote] = useState("");
    const [copiedId, setCopiedId] = useState<string | null>(null);
    const [editCompanyForm, setEditCompanyForm] = useState({
        name: "",
        email: "",
        package_code: "solo",
        plan_status: "trial",
        max_devices: 3,
        read_only: false,
        is_active: true,
    });
    const [companyMembers, setCompanyMembers] = useState<CompanyMemberIdentity[]>([]);
    const [identityQuery, setIdentityQuery] = useState("");
    const [identityResults, setIdentityResults] = useState<AccountSearchResult[]>([]);
    const [accountSearchComplete, setAccountSearchComplete] = useState(false);
    const [identityRole, setIdentityRole] = useState("admin");
    const [confirmAdditionalMembership, setConfirmAdditionalMembership] = useState(false);
    const [identityBusy, setIdentityBusy] = useState(false);
    const [identityMessage, setIdentityMessage] = useState("");
    const [createdInviteCode, setCreatedInviteCode] = useState("");

    useEffect(() => {
        loadCompanies();
    }, []);

    useEffect(() => {
        if (pendingImpersonationRedirect && effectiveRole === "admin") {
            setPendingImpersonationRedirect(false);
            nav("/dashboard");
        }
    }, [pendingImpersonationRedirect, effectiveRole, nav]);

    useEffect(() => {
        if (pendingDemoNav && effectiveRole === pendingDemoNav.role) {
            setPendingDemoNav(null);
            nav(pendingDemoNav.target);
        }
    }, [pendingDemoNav, effectiveRole, nav]);

    async function loadCompanies() {
        setLoading(true);
        try {
            const { data: rows, error } = await supabase.from("companies").select("*").order("created_at", { ascending: false });
            if (error) throw error;

            // Yöneticiler ve aktif üye sayısı sunucudan (company_members RLS'i süper admine
            // başka firmaların üyelerini göstermediği için eski sayım 0 dönüyordu).
            const identityMap = new Map<string, { admins: CompanyAdmin[]; active_member_count: number }>();
            let identitiesOk = false;
            try {
                (await listCompanyIdentities()).forEach((identity) =>
                    identityMap.set(identity.company_id, { admins: identity.admins, active_member_count: identity.active_member_count }),
                );
                identitiesOk = true;
                setIdentityNote("");
            } catch (identityErr) {
                setIdentityNote(
                    isMissingRpcError(identityErr)
                        ? "Firma yöneticileri ve kullanıcı sayıları gösterilemiyor: migration 026 henüz uygulanmamış."
                        : "Firma yöneticileri yüklenemedi.",
                );
            }

            const stats = await Promise.all((rows ?? []).map(async (company) => {
                const identity = identityMap.get(company.id);
                let userCount: number | null = identity ? identity.active_member_count : null;
                if (!identitiesOk) {
                    const { count } = await supabase
                        .from("company_members")
                        .select("*", { count: "exact", head: true })
                        .eq("company_id", company.id);
                    userCount = count ?? null;
                }

                const { count: openTickets } = await supabase
                    .from("support_tickets")
                    .select("*", { count: "exact", head: true })
                    .eq("company_id", company.id)
                    .in("status", ["open", "in_progress"]);

                const { data: lastError } = await supabase
                    .from("error_logs")
                    .select("created_at")
                    .eq("company_id", company.id)
                    .order("created_at", { ascending: false })
                    .limit(1);

                const { count: activeDevices } = await supabase
                    .from("company_devices")
                    .select("*", { count: "exact", head: true })
                    .eq("company_id", company.id)
                    .eq("is_active", true);

                return {
                    id: company.id,
                    name: company.name || "İsimsiz Firma",
                    email: company.email || null,
                    subscription_plan: company.subscription_plan || company.plan_type || "starter",
                    plan_status: company.plan_status || (company.is_active === false ? "suspended" : "trial"),
                    is_active: company.is_active !== false,
                    read_only: company.read_only === true,
                    trial_started_at: company.trial_started_at || company.trial_start || null,
                    trial_end: company.trial_ends_at || null,
                    user_count: userCount || 0,
                    is_pilot: company.is_pilot === true,
                    pilot_until: company.pilot_until ?? null,
                    admins: identity ? identity.admins : null,
                    open_tickets: openTickets || 0,
                    last_error_at: lastError?.[0]?.created_at || null,
                    app_version: "1.0.0",
                    enabled_modules: Array.isArray(company.enabled_modules) ? company.enabled_modules : modulesForPlan(company.package_code || company.subscription_plan || "starter"),
                    enabled_roles: Array.isArray(company.enabled_roles) ? company.enabled_roles.filter((r: string) => editableRoles.includes(r)) : [],
                    package_code: company.package_code || (company.subscription_plan === "starter" ? "solo" : company.subscription_plan || "starter"),
                    max_devices: company.max_devices || defaultDeviceLimit(company.package_code || company.subscription_plan || "starter"),
                    active_device_count: activeDevices || 0,
                };
            }));

            setCompanies(stats);
        } catch (e: any) {
            alert(e?.message || "Firmalar yüklenemedi.");
        } finally {
            setLoading(false);
        }
    }

    async function updateCompany(id: string, patch: Record<string, unknown>) {
        setSavingId(id);
        try {
            const { error } = await supabase.from("companies").update(patch).eq("id", id);
            if (error) throw error;
            await loadCompanies();
        } catch (e: any) {
            alert(e?.message || "Firma güncellenemedi.");
        } finally {
            setSavingId(null);
        }
    }

    async function handleCreateCompany(e: React.FormEvent) {
        e.preventDefault();
        if (!newCompanyForm.name.trim()) {
            alert("Lütfen müşteri / firma adını girin.");
            return;
        }

        setSavingId("new");
        try {
            const trialEndsAt = new Date();
            trialEndsAt.setDate(trialEndsAt.getDate() + Number(newCompanyForm.trial_days || 30));

            const { error } = await supabase.from("companies").insert([{
                name: newCompanyForm.name.trim(),
                subscription_plan: newCompanyForm.package_code === "solo" ? "starter" : newCompanyForm.package_code,
                package_code: newCompanyForm.package_code,
                plan_status: newCompanyForm.plan_status,
                is_active: newCompanyForm.plan_status !== "suspended",
                read_only: newCompanyForm.read_only,
                trial_ends_at: trialEndsAt.toISOString(),
                max_devices: Number(newCompanyForm.max_devices || 3),
                enabled_modules: modulesForPlan(newCompanyForm.package_code),
                enabled_roles: ["admin"],
            }]);

            if (error) throw error;

            alert(`"${newCompanyForm.name}" müşterisi başarıyla eklendi!`);
            setAddModalOpen(false);
            setNewCompanyForm({
                name: "",
                package_code: "solo",
                plan_status: "trial",
                trial_days: 30,
                max_devices: 3,
                read_only: false,
            });
            await loadCompanies();
        } catch (e: any) {
            alert(e?.message || "Firma eklenirken hata oluştu.");
        } finally {
            setSavingId(null);
        }
    }

    function openEditModal(company: CompanyStats) {
        setEditingCompany(company);
        setEditCompanyForm({
            name: company.name,
            email: company.email || "",
            package_code: company.package_code || company.subscription_plan,
            plan_status: company.plan_status,
            max_devices: company.max_devices,
            read_only: company.read_only,
            is_active: company.is_active,
        });
        setIdentityQuery("");
        setIdentityResults([]);
        setAccountSearchComplete(false);
        setIdentityRole("admin");
        setConfirmAdditionalMembership(false);
        setIdentityMessage("");
        setCreatedInviteCode("");
        setCompanyMembers([]);
        void loadCompanyMembers(company.id);
    }

    async function loadCompanyMembers(companyId: string) {
        try {
            const { data, error } = await supabase.rpc("super_admin_list_company_members", { p_company_id: companyId });
            if (error) throw error;
            setCompanyMembers(Array.isArray(data) ? data : []);
        } catch {
            setCompanyMembers([]);
            setIdentityMessage("Bağlı kullanıcılar yüklenemedi. Sunucu güncellemesini kontrol edin.");
        }
    }

    async function searchAccounts() {
        const email = identityQuery.trim().toLowerCase();
        if (email.length < 3) {
            setIdentityMessage("Aramak için en az 3 karakter girin.");
            return;
        }
        setIdentityBusy(true);
        setIdentityMessage("");
        setCreatedInviteCode("");
        setAccountSearchComplete(false);
        try {
            const { data, error } = await supabase.rpc("super_admin_search_accounts_by_email", { p_email: email });
            if (error) throw error;
            setIdentityResults(Array.isArray(data) ? data : []);
            setAccountSearchComplete(true);
            if (!Array.isArray(data) || data.length === 0) setIdentityMessage("Bu e-posta ile mevcut hesap bulunamadı. Kontrollü davet oluşturabilirsiniz.");
        } catch {
            setIdentityMessage("Hesap araması tamamlanamadı. Sunucu güncellemesini kontrol edin.");
        } finally {
            setIdentityBusy(false);
        }
    }

    async function linkAccount(account: AccountSearchResult) {
        if (!editingCompany) return;
        setIdentityBusy(true);
        setIdentityMessage("");
        try {
            const { data, error } = await supabase.rpc("super_admin_link_company_user", {
                p_company_id: editingCompany.id,
                p_user_id: account.user_id,
                p_role: identityRole,
                p_confirm_other_memberships: confirmAdditionalMembership,
            });
            if (error) throw error;
            if (data?.requires_confirmation) {
                setIdentityMessage("Bu hesap başka firmalara zaten bağlı. Mevcut üyeliklerini koruyarak bu firmaya da eklemek için kutuyu işaretleyip tekrar seçin.");
                return;
            }
            setIdentityMessage("Kullanıcı firma üyeliğine eklendi. Diğer firma üyelikleri korunmuştur.");
            setConfirmAdditionalMembership(false);
            await loadCompanyMembers(editingCompany.id);
            await loadCompanies();
        } catch (error) {
            setIdentityMessage(error instanceof Error ? error.message : "Kullanıcı firma ile eşleştirilemedi.");
        } finally {
            setIdentityBusy(false);
        }
    }

    async function createCompanyInvite() {
        if (!editingCompany) return;
        const email = identityQuery.trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            setIdentityMessage("Davet için geçerli bir e-posta adresi girin.");
            return;
        }
        setIdentityBusy(true);
        setIdentityMessage("");
        try {
            const { data, error } = await supabase.rpc("super_admin_create_company_invite", {
                p_company_id: editingCompany.id,
                p_email: email,
                p_role: identityRole,
            });
            if (error) throw error;
            const invite = Array.isArray(data) ? data[0] : data;
            if (!invite?.invite_code) throw new Error("Davet oluşturuldu ancak kod alınamadı.");
            setCreatedInviteCode(invite.invite_code);
            setIdentityMessage("Davet kodu oluşturuldu ve işlem geçmişine yazıldı.");
        } catch (error) {
            setIdentityMessage(error instanceof Error ? error.message : "Davet oluşturulamadı.");
        } finally {
            setIdentityBusy(false);
        }
    }

    async function handleSaveEditCompany(e: React.FormEvent) {
        e.preventDefault();
        if (!editingCompany) return;

        const companyName = String(editCompanyForm.name ?? "").trim();
        if (!companyName) {
            alert("Müşteri / Firma adı boş bırakılamaz.");
            return;
        }
        setSavingId(editingCompany.id);
        try {
            const { error } = await supabase.rpc("super_admin_update_company_details", {
                p_company_id: editingCompany.id,
                p_name: companyName,
                p_contact_email: String(editCompanyForm.email ?? "").trim().toLowerCase() || null,
                p_package_code: editCompanyForm.package_code,
                p_plan_status: editCompanyForm.plan_status,
                p_max_devices: Number(editCompanyForm.max_devices),
                p_read_only: editCompanyForm.read_only,
                p_is_active: editCompanyForm.is_active,
            });
            if (error) throw error;

            alert(`"${editCompanyForm.name}" firmasının bilgileri güncellendi.`);
            setEditingCompany(null);
            await loadCompanies();
        } catch (e: any) {
            alert(e?.message || "Firma güncellenirken hata oluştu.");
        } finally {
            setSavingId(null);
        }
    }

    async function deleteCompany(company: CompanyStats) {
        const confirmName = await requestText(
            `"${company.name}" firmasını ve veritabanı kurallarına göre bağlı kayıtları KALICI OLARAK silmek üzeresiniz!\n\nBu işlem GERİ ALINAMAZ.\n\nSilmeyi onaylamak için firma adını ("${company.name}") yazın:`,
        );

        if (confirmName !== company.name) {
            if (confirmName !== null) alert("Firma adı eşleşmedi, silme işlemi iptal edildi.");
            return;
        }

        setSavingId(company.id);
        try {

            const { data: deletedId, error } = await supabase.rpc("super_admin_delete_company", {
                p_company_id: company.id, p_confirm_name: confirmName,
            });
            if (!error && deletedId !== company.id) throw new Error("Firma silme sonucu doğrulanamadı.");
            if (error) throw error;

            alert(`"${company.name}" firma kaydı kalıcı olarak silindi. Dilerseniz daha sonra tekrar yeni bir müşteri olarak ekleyebilirsiniz.`);
            await loadCompanies();
        } catch (e: any) {
            alert(e?.message || "Firma silinirken hata oluştu.");
        } finally {
            setSavingId(null);
        }
    }

    async function updatePlan(company: CompanyStats, plan: string) {
        await updateCompany(company.id, {
            subscription_plan: plan === "solo" ? "starter" : plan,
            package_code: plan,
            enabled_modules: modulesForPlan(plan),
            ...(plan === "enterprise" ? {} : { max_devices: defaultDeviceLimit(plan) }),
        });
    }

    async function toggleModule(company: CompanyStats, module: string) {
        const current = new Set(company.enabled_modules || []);
        if (current.has(module)) current.delete(module);
        else current.add(module);
        await updateCompany(company.id, { enabled_modules: Array.from(current) });
    }

    async function toggleRole(company: CompanyStats, role: string) {
        const current = new Set(company.enabled_roles || []);
        if (current.has(role)) current.delete(role);
        else current.add(role);
        await updateCompany(company.id, { enabled_roles: Array.from(current) });
    }

    async function loadDeviceManagement(companyId: string) {
        const [{ data: devices, error: devicesError }, ticketsResult] = await Promise.all([
            supabase
                .from("company_devices")
                .select("id,company_id,device_id,device_name,user_agent,browser_name,os_name,ip_address,first_seen_at,last_seen_at,is_active")
                .eq("company_id", companyId)
                .order("last_seen_at", { ascending: false }),
            supabase
                .from("support_tickets")
                .select("id,company_id,user_id,title,status,created_at,support_metadata,profile:profiles(full_name)")
                .eq("company_id", companyId)
                .in("status", ["open", "in_progress"])
                .order("created_at", { ascending: false }),
        ]);

        if (devicesError) throw devicesError;

        setDevicesByCompany((prev) => ({ ...prev, [companyId]: (devices ?? []) as CompanyDevice[] }));

        if (ticketsResult.error) {
            setRequestsByCompany((prev) => ({ ...prev, [companyId]: [] }));
            return;
        }

        const requests = ((ticketsResult.data ?? []) as any[])
            .filter((ticket) => ticket.support_metadata?.kind === "device_limit" || /cihaz/i.test(String(ticket.title || "")))
            .map((ticket) => ({
                ...ticket,
                profile: Array.isArray(ticket.profile) ? ticket.profile[0] : ticket.profile,
            })) as DeviceLimitRequest[];
        setRequestsByCompany((prev) => ({ ...prev, [companyId]: requests }));
    }

    async function toggleDevicePanel(company: CompanyStats) {
        const nextId = expandedCompanyId === company.id ? null : company.id;
        setExpandedCompanyId(nextId);
        if (nextId) {
            setDeviceLimitInputs((prev) => ({ ...prev, [company.id]: String(company.max_devices) }));
            await loadDeviceManagement(company.id).catch((e: any) => alert(e?.message || "Cihaz bilgileri yuklenemedi."));
        }
    }

    async function updateDeviceLimit(company: CompanyStats) {
        const nextLimit = Number(deviceLimitInputs[company.id] || company.max_devices);
        if (!Number.isFinite(nextLimit) || nextLimit < 1) {
            alert("Cihaz limiti en az 1 olmalidir.");
            return;
        }

        setSavingId(company.id);
        try {
            const { error } = await supabase.rpc("super_admin_set_company_device_limit", {
                p_company_id: company.id,
                p_max_devices: nextLimit,
            });
            if (error) {
                const fallback = await supabase.from("companies").update({ max_devices: nextLimit }).eq("id", company.id);
                if (fallback.error) throw fallback.error;
            }
            await loadCompanies();
            await loadDeviceManagement(company.id);
        } catch (e: any) {
            alert(e?.message || "Cihaz limiti guncellenemedi.");
        } finally {
            setSavingId(null);
        }
    }

    async function setDeviceActive(companyId: string, deviceId: string, isActive: boolean) {
        setSavingId(companyId);
        try {
            const { error } = await supabase.rpc("super_admin_set_device_active", {
                p_device_id: deviceId,
                p_is_active: isActive,
            });
            if (error) {
                const fallback = await supabase.from("company_devices").update({ is_active: isActive }).eq("id", deviceId);
                if (fallback.error) throw fallback.error;
            }
            await loadCompanies();
            await loadDeviceManagement(companyId);
        } catch (e: any) {
            alert(e?.message || "Cihaz durumu guncellenemedi.");
        } finally {
            setSavingId(null);
        }
    }

    async function deleteDevice(companyId: string, deviceId: string) {
        if (!window.confirm("Bu cihazi silmek istiyor musunuz? Kullanici bu cihazdan tekrar girerse limit uygunsa yeniden kaydedilir.")) return;
        setSavingId(companyId);
        try {
            const { error } = await supabase.rpc("super_admin_delete_device", { p_device_id: deviceId });
            if (error) {
                const fallback = await supabase.from("company_devices").delete().eq("id", deviceId);
                if (fallback.error) throw fallback.error;
            }
            await loadCompanies();
            await loadDeviceManagement(companyId);
        } catch (e: any) {
            alert(e?.message || "Cihaz silinemedi.");
        } finally {
            setSavingId(null);
        }
    }

    async function approveDeviceRequest(companyId: string, ticketId: string, action: "increase_limit" | "remove_device") {
        setSavingId(companyId);
        try {
            const { error } = await supabase.rpc("super_admin_approve_device_request", {
                p_ticket_id: ticketId,
                p_action: action,
                p_remove_device_id: null,
            });
            if (error) throw error;
            await loadCompanies();
            await loadDeviceManagement(companyId);
        } catch (e: any) {
            alert(e?.message || "Talep onaylanamadi.");
        } finally {
            setSavingId(null);
        }
    }

    function openDemo(company: CompanyStats, role: "admin" | "accountant" | "installer", readOnly = true) {
        setDemoTenantContext(company.id, readOnly);
        setViewingRoleAndUser(role, null);
        const target = role === "accountant" ? "/accounting" : role === "installer" ? "/route/today" : "/dashboard";
        setPendingDemoNav({ role, target });
    }

    const filtered = companies.filter((company) => {
        const q = search.trim().toLocaleLowerCase("tr-TR");
        if (!q) return true;
        return (
            company.name.toLocaleLowerCase("tr-TR").includes(q) ||
            company.id.toLowerCase().includes(q) ||
            (company.admins ?? []).some((a) => (a.email ?? "").toLowerCase().includes(q))
        );
    });

    if (loading) return <div className="p-8 text-center">Yükleniyor...</div>;

    return (
        <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                <div>
                    <h1 className="text-3xl font-black text-slate-900 dark:text-white">Müşteri Firmalar</h1>
                    <p className="mt-1 text-slate-500">Müşteri ekleme, düzenleme, lisans ve kalıcı silme yönetimi.</p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                    <button
                        type="button"
                        onClick={() => setAddModalOpen(true)}
                        className="inline-flex items-center gap-2 rounded-2xl bg-blue-600 px-4 py-2.5 text-sm font-black text-white shadow-lg shadow-blue-500/20 transition hover:bg-blue-700 active:scale-95"
                    >
                        <Plus size={18} />
                        Yeni Müşteri Ekle
                    </button>

                    <button
                        type="button"
                        onClick={() => setAssignModalOpen(true)}
                        className="inline-flex items-center gap-2 rounded-2xl border border-blue-200 bg-white px-4 py-2.5 text-sm font-black text-blue-700 transition hover:bg-blue-50 active:scale-95 dark:border-blue-900 dark:bg-slate-900 dark:text-blue-300"
                    >
                        <UserPlus size={18} />
                        Kullanıcı Ekle
                    </button>

                    <div className="relative w-full sm:w-64">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                        <input
                            type="text"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder="Firma adı, ID veya yönetici e-postası..."
                            className="w-full rounded-2xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 outline-none transition focus:ring-4 focus:ring-blue-500/10 dark:border-slate-700 dark:bg-slate-800"
                        />
                    </div>
                </div>
            </div>

            {identityNote ? (
                <div className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs font-semibold text-amber-800">{identityNote}</div>
            ) : null}
            <div className="grid grid-cols-1 gap-4">
                {filtered.map((company) => (
                    <div key={company.id} className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                        {/* Card Header */}
                        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 pb-4 dark:border-slate-800">
                            <div className="flex items-center gap-3 min-w-0">
                                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-blue-50 text-xl font-black text-blue-600 dark:bg-blue-900/30 dark:text-blue-300">
                                    {company.name.charAt(0).toLocaleUpperCase("tr-TR")}
                                </div>
                                <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <h3 className="truncate text-xl font-black text-slate-900 dark:text-white">{company.name}</h3>
                                        <span className={cn(
                                            "rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase tracking-widest",
                                            isSpecialAccessActive(company) || company.plan_status === "active" ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" :
                                                company.plan_status === "trial" ? "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300" :
                                                    company.plan_status === "expired" ? "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300" :
                                                        "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300",
                                        )}>
                                            {isSpecialAccessActive(company) ? "özel erişim aktif" : company.plan_status}
                                        </span>
                                        {company.read_only ? <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-widest text-slate-600 dark:bg-slate-800 dark:text-slate-300">Read-only</span> : null}
                                    </div>
                                    <div className="mt-1 text-xs font-bold text-slate-500">
                                        Paket: {planLabels[company.package_code] || planLabels[company.subscription_plan] || company.subscription_plan}
                                    </div>
                                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                                        <span className="font-mono break-all">ID: {company.id}</span>
                                        <button
                                            type="button"
                                            onClick={async () => {
                                                if (await copyText(company.id)) {
                                                    setCopiedId(company.id);
                                                    window.setTimeout(() => setCopiedId((cur) => (cur === company.id ? null : cur)), 1500);
                                                }
                                            }}
                                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-0.5 font-bold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                                        >
                                            <Copy size={12} />
                                            {copiedId === company.id ? "Kopyalandı" : "ID kopyala"}
                                        </button>
                                    </div>
                                    {company.admins ? (
                                        <div className="mt-1 text-xs text-slate-500">
                                            {company.admins.filter((a) => a.is_active).length > 1 ? "Yöneticiler: " : "Yönetici: "}
                                            {company.admins.filter((a) => a.is_active).length === 0 ? (
                                                <span className="font-bold text-amber-700">Aktif yönetici yok</span>
                                            ) : (
                                                <span className="font-bold text-slate-700 dark:text-slate-200">
                                                    {company.admins.filter((a) => a.is_active).map((a) => a.email || a.full_name || a.user_id.slice(0, 8)).join(", ")}
                                                </span>
                                            )}
                                        </div>
                                    ) : null}
                                </div>
                            </div>

                            {/* Top Direct Action Buttons */}
                            <div className="flex flex-wrap items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => setAccessTarget({ id: company.id, name: company.name })}
                                    className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-black text-white hover:bg-indigo-700 shadow-sm transition"
                                >
                                    <Clock size={15} />
                                    Süre / Özel Erişim
                                </button>
                                <button
                                    type="button"
                                    onClick={() => openEditModal(company)}
                                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-black text-slate-700 hover:bg-slate-50 shadow-sm dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 transition"
                                >
                                    <PencilLine size={15} />
                                    Düzenle
                                </button>
                                <button
                                    type="button"
                                    disabled={savingId === company.id}
                                    onClick={() => deleteCompany(company)}
                                    className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-black text-red-600 hover:bg-red-100 disabled:opacity-50 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300 transition"
                                >
                                    <Trash2 size={15} />
                                    Kalıcı Sil
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setImpersonationModal({ isOpen: true, companyId: company.id, companyName: company.name })}
                                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-3 py-2 text-xs font-black text-white hover:bg-amber-700 shadow-sm transition"
                                >
                                    <LogIn size={15} />
                                    Firma Olarak Giriş
                                </button>
                            </div>
                        </div>

                        {/* Metric Badge Cards */}
                        <div className="grid grid-cols-2 gap-3 py-4 sm:grid-cols-5 text-xs">
                            <div className="rounded-2xl border border-slate-100 bg-slate-50/60 p-3 dark:border-slate-800 dark:bg-slate-800/40">
                                <span className="text-slate-400 font-bold block mb-0.5">Cihaz</span>
                                <span className="font-black text-slate-900 dark:text-white text-sm">{company.active_device_count} / {company.max_devices}</span>
                            </div>
                            <div className="rounded-2xl border border-slate-100 bg-slate-50/60 p-3 dark:border-slate-800 dark:bg-slate-800/40">
                                <span className="text-slate-400 font-bold block mb-0.5">Kullanıcı</span>
                                <span className="font-black text-slate-900 dark:text-white text-sm">{company.user_count} kişi</span>
                            </div>
                            <div className="rounded-2xl border border-slate-100 bg-slate-50/60 p-3 dark:border-slate-800 dark:bg-slate-800/40">
                                <span className="text-slate-400 font-bold block mb-0.5">Açık Destek</span>
                                <span className="font-black text-slate-900 dark:text-white text-sm">{company.open_tickets} adet</span>
                            </div>
                            <div className="rounded-2xl border border-slate-100 bg-slate-50/60 p-3 dark:border-slate-800 dark:bg-slate-800/40">
                                <span className="text-slate-400 font-bold block mb-0.5">Son Hata</span>
                                <span className="font-black text-slate-900 dark:text-white text-sm">{company.last_error_at ? format(new Date(company.last_error_at), "dd MMM", { locale: tr }) : "Yok"}</span>
                            </div>
                            <div className="rounded-2xl border border-slate-100 bg-slate-50/60 p-3 dark:border-slate-800 dark:bg-slate-800/40 col-span-2 sm:col-span-1">
                                <span className="text-slate-400 font-bold block mb-0.5">{isSpecialAccessActive(company) ? "Özel erişim" : "Deneme"}</span>
                                {isSpecialAccessActive(company) ? (
                                    <span className="font-black text-slate-900 dark:text-white text-sm">{company.pilot_until ? formatTrialDateTR(company.pilot_until, { withTime: true }) : "Süresiz"}</span>
                                ) : (
                                    <span className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                                        Başlangıç: {company.trial_started_at ? formatTrialDateTR(company.trial_started_at, { withTime: true }) : "Yok"}<br />
                                        Bitiş: {company.trial_end ? formatTrialDateTR(company.trial_end, { withTime: true }) : "Yok"}
                                    </span>
                                )}
                            </div>
                        </div>

                        {/* Secondary Controls Bar */}
                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                            <select
                                value={company.plan_status}
                                disabled={savingId === company.id}
                                onChange={(e) => updateCompany(company.id, {
                                    plan_status: e.target.value,
                                    is_active: e.target.value !== "suspended",
                                    read_only: e.target.value === "expired",
                                })}
                                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold dark:border-slate-700 dark:bg-slate-800"
                            >
                                <option value="trial">Trial</option>
                                <option value="active">Active</option>
                                <option value="expired">Expired</option>
                                <option value="suspended">Suspended</option>
                            </select>
                            <select
                                value={company.package_code || company.subscription_plan}
                                disabled={savingId === company.id}
                                onChange={(e) => updatePlan(company, e.target.value)}
                                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold dark:border-slate-700 dark:bg-slate-800"
                            >
                                <option value="starter">Başlangıç</option>
                                <option value="solo">Solo Perdeci</option>
                                <option value="pro">Profesyonel</option>
                                <option value="enterprise">Kurumsal</option>
                            </select>
                            <button
                                type="button"
                                onClick={() => updateCompany(company.id, { read_only: !company.read_only })}
                                className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-black text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                            >
                                {company.read_only ? "Yazmayı Aç" : "Read-only"}
                            </button>
                            <button
                                type="button"
                                onClick={() => toggleDevicePanel(company)}
                                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-black text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                            >
                                <MonitorSmartphone size={15} />
                                Cihazlar
                            </button>
                            <button
                                type="button"
                                onClick={() => openDemo(company, "admin", true)}
                                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2 text-xs font-black text-white hover:bg-blue-700"
                            >
                                <Eye size={15} />
                                Demo İzle
                            </button>
                            <button
                                type="button"
                                onClick={() => openDemo(company, "admin", false)}
                                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-black text-white hover:bg-emerald-700"
                            >
                                <PencilLine size={15} />
                                İşlem Modu
                            </button>
                        </div>
                        <div className="mt-4 border-t border-slate-100 pt-4 dark:border-slate-800">
                            <div className="mb-2 text-xs font-black uppercase tracking-wide text-slate-500">Firma Modülleri</div>
                            <div className="flex flex-wrap gap-2">
                                {editableModules.map((module) => {
                                    const active = company.enabled_modules.includes(module);
                                    return (
                                        <button
                                            key={module}
                                            type="button"
                                            disabled={savingId === company.id}
                                            onClick={() => toggleModule(company, module)}
                                            className={cn(
                                                "rounded-xl border px-3 py-2 text-xs font-black transition",
                                                active
                                                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-900/20 dark:text-emerald-200"
                                                    : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400",
                                            )}
                                        >
                                            {moduleLabels[module] || module}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                        <div className="mt-4 border-t border-slate-100 pt-4 dark:border-slate-800">
                            <div className="mb-2 text-xs font-black uppercase tracking-wide text-slate-500">Firma Rolleri (Çoklu Kullanıcı)</div>
                            <p className="mb-2 text-[11px] text-slate-400">0 veya 1 rol açıksa firma Solo Perdeci (tek kullanıcı) deneyimini görür. 2+ rol açılırsa firma içinde rol değiştirme aktif olur.</p>
                            <div className="flex flex-wrap gap-2">
                                {editableRoles.map((role) => {
                                    const active = company.enabled_roles.includes(role);
                                    return (
                                        <button
                                            key={role}
                                            type="button"
                                            disabled={savingId === company.id}
                                            onClick={() => toggleRole(company, role)}
                                            className={cn(
                                                "rounded-xl border px-3 py-2 text-xs font-black transition",
                                                active
                                                    ? "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900/60 dark:bg-blue-900/20 dark:text-blue-200"
                                                    : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400",
                                            )}
                                        >
                                            {roleLabels[role] || role}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                        {expandedCompanyId === company.id && (
                            <div className="mt-4 border-t border-slate-100 pt-4 dark:border-slate-800">
                                <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                                    <div>
                                        <div className="text-xs font-black uppercase tracking-wide text-slate-500">Cihaz Yonetimi</div>
                                        <div className="mt-1 text-sm text-slate-500">
                                            Aktif cihaz: {company.active_device_count} / Lisans limiti: {company.max_devices}
                                        </div>
                                    </div>
                                    <div className="flex flex-col gap-2 sm:flex-row">
                                        <input
                                            type="number"
                                            min={1}
                                            value={deviceLimitInputs[company.id] ?? String(company.max_devices)}
                                            onChange={(e) => setDeviceLimitInputs((prev) => ({ ...prev, [company.id]: e.target.value }))}
                                            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold outline-none dark:border-slate-700 dark:bg-slate-800 sm:w-28"
                                        />
                                        <button
                                            type="button"
                                            disabled={savingId === company.id}
                                            onClick={() => updateDeviceLimit(company)}
                                            className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-sm font-black text-white hover:bg-slate-800 disabled:opacity-60"
                                        >
                                            <Plus size={16} />
                                            Limiti Kaydet
                                        </button>
                                    </div>
                                </div>

                                {(requestsByCompany[company.id] ?? []).length > 0 && (
                                    <div className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-900/50 dark:bg-amber-950/20">
                                        <div className="mb-3 text-xs font-black uppercase tracking-wide text-amber-700 dark:text-amber-200">Bekleyen Cihaz Talepleri</div>
                                        <div className="space-y-2">
                                            {(requestsByCompany[company.id] ?? []).map((request) => (
                                                <div key={request.id} className="flex flex-col gap-3 rounded-xl bg-white p-3 text-sm dark:bg-slate-900 lg:flex-row lg:items-center lg:justify-between">
                                                    <div className="min-w-0">
                                                        <div className="font-black text-slate-900 dark:text-white">{request.title || "Cihaz limiti talebi"}</div>
                                                        <div className="mt-1 text-xs text-slate-500">
                                                            {request.profile?.full_name || "Kullanici"} - {format(new Date(request.created_at), "dd MMM yyyy HH:mm", { locale: tr })}
                                                        </div>
                                                        <div className="mt-1 truncate text-xs text-slate-400">
                                                            {request.support_metadata?.device_name || request.support_metadata?.requested_device_id || "Yeni cihaz"}
                                                        </div>
                                                    </div>
                                                    <div className="flex flex-col gap-2 sm:flex-row">
                                                        <button
                                                            type="button"
                                                            disabled={savingId === company.id}
                                                            onClick={() => approveDeviceRequest(company.id, request.id, "increase_limit")}
                                                            className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-black text-white hover:bg-emerald-700 disabled:opacity-60"
                                                        >
                                                            <CheckCircle2 size={16} />
                                                            Limit Artir
                                                        </button>
                                                        <button
                                                            type="button"
                                                            disabled={savingId === company.id}
                                                            onClick={() => approveDeviceRequest(company.id, request.id, "remove_device")}
                                                            className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-3 py-2 text-xs font-black text-white hover:bg-blue-700 disabled:opacity-60"
                                                        >
                                                            <Trash2 size={16} />
                                                            Eskiyi Kaldir
                                                        </button>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}

                                <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
                                    <table className="min-w-full divide-y divide-slate-200 text-sm dark:divide-slate-800">
                                        <thead className="bg-slate-50 text-left text-xs font-black uppercase tracking-wide text-slate-500 dark:bg-slate-950/60">
                                            <tr>
                                                <th className="px-4 py-3">Cihaz</th>
                                                <th className="px-4 py-3">Tarayici / OS</th>
                                                <th className="px-4 py-3">Son Giris</th>
                                                <th className="px-4 py-3">IP</th>
                                                <th className="px-4 py-3">Durum</th>
                                                <th className="px-4 py-3 text-right">Islem</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100 bg-white dark:divide-slate-800 dark:bg-slate-900">
                                            {(devicesByCompany[company.id] ?? []).map((device) => (
                                                <tr key={device.id}>
                                                    <td className="px-4 py-3">
                                                        <div className="font-bold text-slate-900 dark:text-white">{device.device_name || "Adsiz cihaz"}</div>
                                                        <div className="max-w-[220px] truncate text-xs text-slate-400">{device.device_id}</div>
                                                    </td>
                                                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                                                        <div>{device.browser_name || "Bilinmiyor"}</div>
                                                        <div className="text-xs text-slate-400">{device.os_name || device.user_agent || "-"}</div>
                                                    </td>
                                                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                                                        {device.last_seen_at ? format(new Date(device.last_seen_at), "dd MMM yyyy HH:mm", { locale: tr }) : "-"}
                                                    </td>
                                                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{device.ip_address || "-"}</td>
                                                    <td className="px-4 py-3">
                                                        <span className={cn(
                                                            "rounded-full px-2 py-1 text-[10px] font-black uppercase tracking-widest",
                                                            device.is_active === false ? "bg-slate-100 text-slate-600" : "bg-emerald-100 text-emerald-700",
                                                        )}>
                                                            {device.is_active === false ? "Pasif" : "Aktif"}
                                                        </span>
                                                    </td>
                                                    <td className="px-4 py-3">
                                                        <div className="flex justify-end gap-2">
                                                            <button
                                                                type="button"
                                                                title={device.is_active === false ? "Aktife al" : "Pasife al"}
                                                                disabled={savingId === company.id}
                                                                onClick={() => setDeviceActive(company.id, device.id, device.is_active === false)}
                                                                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200"
                                                            >
                                                                <Power size={16} />
                                                            </button>
                                                            <button
                                                                type="button"
                                                                title="Cihazi sil"
                                                                disabled={savingId === company.id}
                                                                onClick={() => deleteDevice(company.id, device.id)}
                                                                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-60 dark:border-red-900/60"
                                                            >
                                                                <Trash2 size={16} />
                                                            </button>
                                                        </div>
                                                    </td>
                                                </tr>
                                            ))}
                                            {(devicesByCompany[company.id] ?? []).length === 0 && (
                                                <tr>
                                                    <td colSpan={6} className="px-4 py-6 text-center text-sm text-slate-400">
                                                        Bu firmada kayitli cihaz yok.
                                                    </td>
                                                </tr>
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        )}
                    </div>
                ))}
            </div>

            {/* Yeni Müşteri Ekle Modal */}
            {assignModalOpen && (
                <AssignUserToCompanyModal
                    companies={companies.map((c) => ({ id: c.id, name: c.name }))}
                    onClose={() => setAssignModalOpen(false)}
                    onDone={loadCompanies}
                />
            )}

            {addModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
                    <div className="w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900 max-h-[calc(100dvh-2rem)] overflow-y-auto">
                        <div className="flex items-center justify-between border-b border-slate-100 pb-4 dark:border-slate-800">
                            <div className="flex items-center gap-3">
                                <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-300">
                                    <Building2 size={20} />
                                </div>
                                <div>
                                    <h3 className="text-lg font-black text-slate-900 dark:text-white">Yeni Müşteri / Firma Ekle</h3>
                                    <p className="text-xs text-slate-500">Sisteme yeni bir müşteri tanımı yapın.</p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setAddModalOpen(false)}
                                className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                                <X size={20} />
                            </button>
                        </div>

                        <form onSubmit={handleCreateCompany} className="mt-5 space-y-4">
                            <div>
                                <label className="block text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1">
                                    Müşteri / Firma Adı *
                                </label>
                                <input
                                    type="text"
                                    required
                                    value={newCompanyForm.name}
                                    onChange={(e) => setNewCompanyForm({ ...newCompanyForm, name: e.target.value })}
                                    placeholder="Örn: Yılmaz Perde Dokuma Ltd."
                                    className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-bold text-slate-900 outline-none transition focus:border-blue-500 focus:bg-white dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                                />
                            </div>

                            <div>
                                <label className="block text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1" htmlFor="edit_company_contact_email">
                                    Firma iletişim e-postası
                                </label>
                                <input
                                    id="edit_company_contact_email"
                                    type="email"
                                    autoComplete="email"
                                    value={editCompanyForm.email}
                                    onChange={(e) => setEditCompanyForm({ ...editCompanyForm, email: e.target.value })}
                                    placeholder="iletisim@firma.com"
                                    className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-bold text-slate-900 outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                                />
                                <p className="mt-1 text-xs text-slate-500">Bu alan yalnızca firma iletişim bilgisidir; giriş hesabının e-postası değişmez.</p>
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1">
                                        Paket
                                    </label>
                                    <select
                                        value={newCompanyForm.package_code}
                                        onChange={(e) => setNewCompanyForm({ ...newCompanyForm, package_code: e.target.value })}
                                        className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-bold text-slate-900 outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                                    >
                                        <option value="solo">Solo Perdeci</option>
                                        <option value="starter">Başlangıç</option>
                                        <option value="pro">Profesyonel</option>
                                        <option value="enterprise">Kurumsal</option>
                                    </select>
                                </div>
                                <div>
                                    <label className="block text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1">
                                        Durum
                                    </label>
                                    <select
                                        value={newCompanyForm.plan_status}
                                        onChange={(e) => setNewCompanyForm({ ...newCompanyForm, plan_status: e.target.value })}
                                        className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-bold text-slate-900 outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                                    >
                                        <option value="trial">Deneme (Trial)</option>
                                        <option value="active">Aktif (Active)</option>
                                    </select>
                                </div>
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1">
                                        Deneme Süresi (Gün)
                                    </label>
                                    <input
                                        type="number"
                                        min={1}
                                        max={365}
                                        value={newCompanyForm.trial_days}
                                        onChange={(e) => setNewCompanyForm({ ...newCompanyForm, trial_days: Number(e.target.value) })}
                                        className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-bold text-slate-900 outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1">
                                        Cihaz Limiti
                                    </label>
                                    <input
                                        type="number"
                                        min={1}
                                        max={50}
                                        value={newCompanyForm.max_devices}
                                        onChange={(e) => setNewCompanyForm({ ...newCompanyForm, max_devices: Number(e.target.value) })}
                                        className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-bold text-slate-900 outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                                    />
                                </div>
                            </div>

                            <div className="flex items-center gap-2 pt-2">
                                <input
                                    type="checkbox"
                                    id="add_read_only"
                                    checked={newCompanyForm.read_only}
                                    onChange={(e) => setNewCompanyForm({ ...newCompanyForm, read_only: e.target.checked })}
                                    className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                                />
                                <label htmlFor="add_read_only" className="text-xs font-bold text-slate-700 dark:text-slate-300">
                                    Salt Okunur (Yazma Korumalı / Read-Only Demo)
                                </label>
                            </div>

                            <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                                <button
                                    type="button"
                                    onClick={() => setAddModalOpen(false)}
                                    className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                                >
                                    İptal
                                </button>
                                <button
                                    type="submit"
                                    disabled={savingId === "new"}
                                    className="rounded-2xl bg-blue-600 px-5 py-2.5 text-sm font-black text-white hover:bg-blue-700 disabled:opacity-60"
                                >
                                    {savingId === "new" ? "Kaydediliyor..." : "Müşteriyi Oluştur"}
                                </button>
                            </div>
                        </form>

                        <section className="mt-5 border-t border-slate-100 pt-5 dark:border-slate-800" aria-label="Firma kullanıcı eşleştirme">
                            <h4 className="text-sm font-black text-slate-900 dark:text-white">Bağlı kullanıcılar</h4>
                            <div className="mt-2 space-y-2">
                                {companyMembers.map((member) => (
                                    <div key={member.user_id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-sm dark:bg-slate-800/60">
                                        <span className="min-w-0 break-all font-semibold">{member.full_name || member.email || member.user_id}</span>
                                        <span className="text-xs text-slate-500">{member.email} · {roleLabels[member.role] || member.role} · {member.is_active ? "Aktif" : "Pasif"}</span>
                                    </div>
                                ))}
                                {companyMembers.length === 0 ? <p className="text-xs text-slate-500">Bu firmada listelenecek kullanıcı bulunamadı.</p> : null}
                            </div>

                            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                                <label className="sr-only" htmlFor="company_account_email">Giriş hesabı e-postası</label>
                                <input
                                    id="company_account_email"
                                    type="email"
                                    autoComplete="off"
                                    value={identityQuery}
                                    onChange={(e) => {
                                        setIdentityQuery(e.target.value);
                                        setIdentityResults([]);
                                        setAccountSearchComplete(false);
                                        setIdentityMessage("");
                                        setConfirmAdditionalMembership(false);
                                    }}
                                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void searchAccounts(); } }}
                                    placeholder="Giriş hesabı e-postası"
                                    className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                                />
                                <select value={identityRole} onChange={(e) => setIdentityRole(e.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800" aria-label="Firma rolü">
                                    {editableRoles.map((role) => <option key={role} value={role}>{roleLabels[role]}</option>)}
                                </select>
                                <button type="button" onClick={() => void searchAccounts()} disabled={identityBusy} className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-3 py-2 text-sm font-bold text-white disabled:opacity-60 dark:bg-slate-700">
                                    <Search size={16} /> Bul
                                </button>
                            </div>
                            {identityResults.map((account) => (
                                <div key={account.user_id} className="mt-2 rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-700">
                                    <div className="font-bold">{account.full_name || account.email}</div>
                                    <div className="text-xs text-slate-500">{account.email} · {account.email_confirmed_at ? "E-posta doğrulanmış" : "E-posta doğrulanmamış"}</div>
                                    {account.memberships?.length ? <div className="mt-1 text-xs text-amber-700 dark:text-amber-300">Mevcut üyelikler: {account.memberships.map((m) => `${m.company_name} (${roleLabels[m.role] || m.role}${m.is_active ? "" : ", pasif"})`).join(", ")}</div> : null}
                                    <button type="button" onClick={() => void linkAccount(account)} disabled={identityBusy || !account.email_confirmed_at || account.is_active === false || account.profile_role === "super_admin" || (account.memberships?.some((membership) => membership.company_id !== editingCompany?.id) && !confirmAdditionalMembership)} className="mt-2 inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-xs font-black text-white disabled:opacity-50">
                                        <UserPlus size={15} /> Firmaya bağla
                                    </button>
                                </div>
                            ))}
                            {identityResults.some((account) => account.memberships?.some((membership) => membership.company_id !== editingCompany?.id)) ? (
                                <label className="mt-3 flex items-start gap-2 text-xs font-semibold text-amber-800 dark:text-amber-200">
                                    <input type="checkbox" checked={confirmAdditionalMembership} onChange={(e) => setConfirmAdditionalMembership(e.target.checked)} className="mt-0.5" />
                                    Diğer firma üyeliklerini kaldırmadan bu firmaya ayrıca ekle.
                                </label>
                            ) : null}
                            {identityMessage ? <p role="status" className="mt-3 rounded-lg bg-slate-50 p-3 text-xs dark:bg-slate-800">{identityMessage}</p> : null}
                            {accountSearchComplete && identityResults.length === 0 ? (
                                <button type="button" onClick={() => void createCompanyInvite()} disabled={identityBusy} className="mt-2 inline-flex items-center gap-2 rounded-lg border border-blue-300 px-3 py-2 text-xs font-bold text-blue-700 disabled:opacity-50 dark:border-blue-800 dark:text-blue-300">
                                    <Mail size={15} /> Bu e-postaya davet kodu oluştur
                                </button>
                            ) : null}
                            {createdInviteCode ? <div className="mt-2 rounded-lg bg-emerald-50 p-3 font-mono text-lg font-black text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200">{createdInviteCode}</div> : null}
                        </section>
                    </div>
                </div>
            )}

            {/* Müşteri Düzenle Modal */}
            {editingCompany && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
                    <div className="w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900 max-h-[calc(100dvh-2rem)] overflow-y-auto">
                        <div className="flex items-center justify-between border-b border-slate-100 pb-4 dark:border-slate-800">
                            <div className="flex items-center gap-3">
                                <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-50 text-amber-600 dark:bg-amber-900/30 dark:text-amber-300">
                                    <PencilLine size={20} />
                                </div>
                                <div>
                                    <h3 className="text-lg font-black text-slate-900 dark:text-white">Müşteri Bilgilerini Düzenle</h3>
                                    <p className="text-xs text-slate-500">{editingCompany.name}</p>
                                    <p className="font-mono text-[11px] text-slate-400 break-all">ID: {editingCompany.id}</p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setEditingCompany(null)}
                                className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                                <X size={20} />
                            </button>
                        </div>

                        <form onSubmit={handleSaveEditCompany} className="mt-5 space-y-4">
                            <div>
                                <label className="block text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1">
                                    Müşteri / Firma Adı *
                                </label>
                                <input
                                    id="edit_company_name"
                                    name="company_name"
                                    type="text"
                                    required
                                    autoComplete="organization"
                                    autoFocus
                                    value={editCompanyForm.name ?? ""}
                                    onInput={(e) => {
                                        const value = e.currentTarget.value;
                                        setEditCompanyForm((prev) => ({ ...prev, name: value }));
                                    }}
                                    onChange={(e) => {
                                        const value = e.currentTarget.value;
                                        setEditCompanyForm((prev) => ({ ...prev, name: value }));
                                    }}
                                    className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-bold text-slate-900 outline-none transition focus:border-blue-500 focus:bg-white dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                                />
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1">
                                        Paket
                                    </label>
                                    <select
                                        value={editCompanyForm.package_code}
                                        onChange={(e) => setEditCompanyForm({ ...editCompanyForm, package_code: e.target.value })}
                                        className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-bold text-slate-900 outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                                    >
                                        <option value="solo">Solo Perdeci</option>
                                        <option value="starter">Başlangıç</option>
                                        <option value="pro">Profesyonel</option>
                                        <option value="enterprise">Kurumsal</option>
                                    </select>
                                </div>
                                <div>
                                    <label className="block text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1">
                                        Durum
                                    </label>
                                    <select
                                        value={editCompanyForm.plan_status}
                                        onChange={(e) => setEditCompanyForm({ ...editCompanyForm, plan_status: e.target.value })}
                                        className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-bold text-slate-900 outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                                    >
                                        <option value="trial">Trial (Deneme)</option>
                                        <option value="active">Active (Aktif)</option>
                                        <option value="expired">Expired (Süresi Doldu)</option>
                                        <option value="suspended">Suspended (Askıda)</option>
                                    </select>
                                </div>
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1">
                                        {isSpecialAccessActive(editingCompany) ? "Temel deneme tarihleri (özel erişim aktif)" : "Deneme tarihleri"}
                                    </label>
                                    <div className="rounded-2xl border border-slate-200 bg-slate-100 px-4 py-2.5 text-sm font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200">
                                        Başlangıç: {editingCompany.trial_started_at ? formatTrialDateTR(editingCompany.trial_started_at, { withTime: true }) : "Yok"}<br />
                                        Bitiş: {editingCompany.trial_end ? formatTrialDateTR(editingCompany.trial_end, { withTime: true }) : "Yok"}
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const target = { id: editingCompany.id, name: editingCompany.name };
                                            setEditingCompany(null);
                                            setAccessTarget(target);
                                        }}
                                        className="mt-1 text-xs font-black text-indigo-600 hover:underline"
                                    >
                                        Süre / Özel Erişim ile değiştir
                                    </button>
                                </div>
                                <div>
                                    <label className="block text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1">
                                        Cihaz Limiti
                                    </label>
                                    <input
                                        type="number"
                                        min={1}
                                        max={50}
                                        value={editCompanyForm.max_devices}
                                        onChange={(e) => setEditCompanyForm({ ...editCompanyForm, max_devices: Number(e.target.value) })}
                                        className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-bold text-slate-900 outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                                    />
                                </div>
                            </div>

                            <div className="flex flex-col gap-2 pt-2">
                                <div className="flex items-center gap-2">
                                    <input
                                        type="checkbox"
                                        id="edit_read_only"
                                        checked={editCompanyForm.read_only}
                                        onChange={(e) => setEditCompanyForm({ ...editCompanyForm, read_only: e.target.checked })}
                                        className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                                    />
                                    <label htmlFor="edit_read_only" className="text-xs font-bold text-slate-700 dark:text-slate-300">
                                        Salt Okunur (Read-Only Demo Modu)
                                    </label>
                                </div>
                                <div className="flex items-center gap-2">
                                    <input
                                        type="checkbox"
                                        id="edit_is_active"
                                        checked={editCompanyForm.is_active}
                                        onChange={(e) => setEditCompanyForm({ ...editCompanyForm, is_active: e.target.checked })}
                                        className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                                    />
                                    <label htmlFor="edit_is_active" className="text-xs font-bold text-slate-700 dark:text-slate-300">
                                        Firma Hesabı Aktif
                                    </label>
                                </div>
                            </div>

                            <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                                <button
                                    type="button"
                                    onClick={() => setEditingCompany(null)}
                                    className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                                >
                                    İptal
                                </button>
                                <button
                                    type="submit"
                                    disabled={savingId === editingCompany.id}
                                    className="rounded-2xl bg-blue-600 px-5 py-2.5 text-sm font-black text-white hover:bg-blue-700 disabled:opacity-60"
                                >
                                    {savingId === editingCompany.id ? "Kaydediliyor..." : "Değişiklikleri Kaydet"}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Impersonation Modal */}
            <ImpersonationModal
                isOpen={impersonationModal.isOpen}
                onClose={() => setImpersonationModal({ ...impersonationModal, isOpen: false })}
                companyId={impersonationModal.companyId}
                companyName={impersonationModal.companyName}
                onSuccess={() => {
                    const readOnly = localStorage.getItem("impersonation_read_only") !== "false";
                    setDemoTenantContext(impersonationModal.companyId, readOnly);
                    setViewingRoleAndUser("admin", null);
                    setPendingImpersonationRedirect(true);
                }}
            />
            {accessTarget ? (
                <CompanyAccessManager
                    companyId={accessTarget.id}
                    companyName={accessTarget.name}
                    onClose={() => setAccessTarget(null)}
                    onChanged={loadCompanies}
                />
            ) : null}
        </div>
    );
}
