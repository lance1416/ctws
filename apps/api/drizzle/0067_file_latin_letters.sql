-- A person whose name starts with a stroked, joined or wide Latin letter was filed under "#".
-- The key is made from the family name, else the given name, as the app makes it.
UPDATE people p SET sort_key = upper(translate(
    left(n.word, 1),
    'ØøŒœŁłĐđÐðÆæßẞÞþĦħＡＢＣＤＥＦＧＨＩＪＫＬＭＮＯＰＱＲＳＴＵＶＷＸＹＺａｂｃｄｅｆｇｈｉｊｋｌｍｎｏｐｑｒｓｔｕｖｗｘｙｚ',
    'OOOOLLDDDDAASSTTHHABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'))
FROM (
  SELECT id, coalesce(nullif(btrim(family_name), ''), btrim(given_name)) AS word FROM people
) n
WHERE n.id = p.id AND p.sort_key = '#'
  AND left(n.word, 1) ~ '^[ØøŒœŁłĐđÐðÆæßẞÞþĦħＡ-Ｚａ-ｚ]$';
