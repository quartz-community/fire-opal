/// @description Move the player
var _speed = 4;
if (keyboard_check(vk_right)) {
    x += _speed;
}
function take_damage(_amount) {
    hp = max(0, hp - _amount);
    show_debug_message("hp: " + string(hp));
}
