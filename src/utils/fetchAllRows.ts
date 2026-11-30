/** Supabase tek istekte en fazla 1000 satir dondurur; tum satirlari sayfa sayfa toplar. */
export async function fetchAllRows<T = any>(
    page: (from: number, to: number) => PromiseLike<{ data: any; error: any }>,
    pageSize = 1000,
): Promise<{ data: T[]; error: any }> {
    const all: T[] = [];
    for (let from = 0; ; from += pageSize) {
        const { data, error } = await page(from, from + pageSize - 1);
        if (error) return { data: all, error };
        all.push(...((data ?? []) as T[]));
        if (!data || data.length < pageSize) return { data: all, error: null };
    }
}
