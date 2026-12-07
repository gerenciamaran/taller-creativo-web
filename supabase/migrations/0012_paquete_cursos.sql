-- Textos del paquete completo: ahora son cursos virtuales en video (no solo guías en PDF).
update bundles
   set name = 'Paquete completo: los 4 cursos',
       description = 'Dibujo, Pintura, Jabones y Velas en video, con guías en PDF de apoyo y todos los bonos.'
 where code = 'paquete-completo';
