{* the user list *}
<h1>{$title|escape}</h1>
<ul>
{foreach $users as $user}
  <li class="{if $user.active}on{else}off{/if}">{$user.name}</li>
{/foreach}
</ul>
