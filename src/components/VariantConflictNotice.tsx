import type { ChosenVariant, VariantConflict } from "../utils/variantSelection";

/** Elle girilen renk / kod secilen varyantla celisiyorsa kaydetmeden once dogrulatir. */
export function VariantConflictNotice({ variant, productName, conflicts, confirmed, onUseVariant, onKeep }: {
    variant: ChosenVariant;
    productName: string;
    conflicts: VariantConflict[];
    confirmed: boolean;
    onUseVariant: () => void;
    onKeep: () => void;
}) {
    if (conflicts.length === 0) return null;
    if (confirmed) {
        return (
            <p className="mt-3 text-xs font-semibold text-slate-500 dark:text-slate-400" data-variant-conflict="confirmed">
                Farklı renk / kod bilgisi onaylandı: {conflicts.map((c) => `${c.label} "${c.value}"`).join(", ")}
            </p>
        );
    }
    return (
        <div role="alert" data-variant-conflict="open" className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
            <p className="font-bold">Seçilen varyantla uyuşmayan bilgi var. Kaydetmeden önce doğrulayın.</p>
            <p className="mt-1 break-words">Seçilen: {productName} (renk: {variant.color || "-"}, kod: {variant.code || "-"})</p>
            <ul className="mt-1 list-disc pl-5">
                {conflicts.map((c) => <li key={c.label} className="break-words">{c.label}: <b>{c.value}</b></li>)}
            </ul>
            <div className="mt-2 flex flex-col sm:flex-row gap-2">
                <button type="button" onClick={onUseVariant} className="min-h-11 rounded-lg bg-amber-600 px-3 py-2 text-xs font-bold text-white">Seçilen varyantın bilgilerini kullan</button>
                <button type="button" onClick={onKeep} className="min-h-11 rounded-lg border border-amber-500 px-3 py-2 text-xs font-bold">Yazılan bilgi doğru, böyle kaydet</button>
            </div>
        </div>
    );
}
