-- Return all user categories (both expense and income) plus typed lists from shortcut_get_meta
-- so /api/shortcut honors custom income/expense categories and never resurrects deleted defaults.

create or replace function public.shortcut_get_meta(p_token text)
returns json
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_user_id uuid;
  v_currency text;
  v_wallets json;
  v_categories json;
  v_expense_categories json;
  v_income_categories json;
begin
  if nullif(trim(coalesce(p_token, '')), '') is null then
    return json_build_object('error', 'Invalid Shortcut Token');
  end if;

  select user_id, currency
    into v_user_id, v_currency
    from public.user_settings
   where shortcut_token = trim(p_token)
   limit 1;

  if v_user_id is null then
    return json_build_object('error', 'Invalid Shortcut Token');
  end if;

  select coalesce(json_agg(name order by created_at asc, id asc), '[]'::json)
    into v_wallets
    from public.wallets
   where user_id = v_user_id;

  select coalesce(json_agg(name order by created_at asc, id asc), '[]'::json)
    into v_categories
    from public.categories
   where user_id = v_user_id;

  select coalesce(json_agg(name order by created_at asc, id asc), '[]'::json)
    into v_expense_categories
    from public.categories
   where user_id = v_user_id
     and type = 'expense';

  select coalesce(json_agg(name order by created_at asc, id asc), '[]'::json)
    into v_income_categories
    from public.categories
   where user_id = v_user_id
     and type = 'income';

  return json_build_object(
    'currency', v_currency,
    'wallets', v_wallets,
    'categories', v_categories,
    'expense_categories', v_expense_categories,
    'income_categories', v_income_categories
  );
end;
$function$;

grant execute on function public.shortcut_get_meta(text) to anon, authenticated, service_role;
