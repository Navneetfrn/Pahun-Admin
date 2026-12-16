-- The first fair list came with made-up "Pahun artisans at this fair" numbers. No artisan is on
-- Pahun yet, so they were untrue. Reset only the seeded values; a number staff set since stays.
update public.melas set pahun_artisans = 0
 where (name, pahun_artisans) in (
   ('Surajkund International Crafts Mela', 38),
   ('Shilpgram Utsav', 18),
   ('Dilli Haat Crafts Bazaar', 12),
   ('Pushkar Fair', 24));
