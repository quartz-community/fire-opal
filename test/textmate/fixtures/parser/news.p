@CLASS
news

@USE
utils.p

# Test text written for Opal (MIT): a Parser3 class that lists news.
@main[]
^header[Latest news]
<ul class="news ^if($is_archive){archive}">
^news_list[]{
	<li><a href="/news/$item.id/">$item.title</a> ^date::create($item.created).sql-string[]</li>
}
</ul>
^rem{ a comment block with {nested} braces }

@news_list[limit;code][result_table;count]
$result_table[^table::sql{SELECT id, title, created FROM news LIMIT $limit}]
$count(^result_table.count[])
^if($count > 0 && def $code){
	^result_table.menu{
		$item[$.id[$result_table.id] $.title[$result_table.title]]
		$code
	}[^#0A]
}{
	<p>No news: ^$0.00 ^; nothing to show</p>
}
^switch[$form:mode]{
	^case[full]{ $limit(10) }
	^case[DEFAULT]{ $limit(5 * 2) }
}

@GET_total[]
$result(^math:round($count / 3.5e1))
