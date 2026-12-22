// spawn a patrol
private _grp = createGroup west;
private _pos = getMarkerPos "patrol_start";
for "_i" from 1 to 4 do {
    _unit = _grp createUnit ["B_Soldier_F", _pos, [], 0, "FORM"];
};
if (count units _grp > 0) then {
    hint format ["%1 units", count units _grp];
};
