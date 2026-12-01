-- Datos de la preventa de Dibujo y Pintura (2026-11-30): 20 % menos sobre el precio de promoción de $49.000.
--   Cada curso: 39.200 (US$11,20), tachado 49.000 (US$14). Se vende ya Jabones + Velas, y van primero en el catálogo.
--   Los paquetes quedan al precio que el carrito calcula solo (descuento por cantidad sobre los precios ya rebajados):
--   Dibujo + Pintura = 78.400 × (1 − 20,41 %) = 62.400 · Las 4 guías = 176.400 × (1 − 40,82 %) = 104.400.
update courses set presale_percent = 20, price_cop = 39200, price_usd = 11.20, list_price_cop = 49000, list_price_usd = 14 where slug in ('dibujo', 'pintura');
update courses set sort_order = 10 where slug = 'jabones';
update courses set sort_order = 20 where slug = 'velas';
update courses set sort_order = 30 where slug = 'dibujo';
update courses set sort_order = 40 where slug = 'pintura';
update bundles set price_cop = 62400, price_usd = 18, sort_order = 20 where code = 'dibujo-pintura';
update bundles set price_cop = 78000, price_usd = 22.5, sort_order = 10 where code = 'jabones-velas';
update bundles set price_cop = 104400, price_usd = 30, sort_order = 30 where code = 'paquete-completo';
