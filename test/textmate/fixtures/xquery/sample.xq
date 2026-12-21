xquery version "3.1";
(: books under 30 :)
declare variable $max := 30;
for $b in doc("books.xml")//book
where $b/price < $max
order by $b/title
return <book year="{$b/@year}">{ string($b/title) }</book>
