// a weapon
class MyWeapon extends Weapon
    config(Game);

var() float FireRate;
var int Ammo;

function Fire(float Value)
{
    if (Ammo > 0)
    {
        Ammo--;
        `log("Fired" @ Ammo);
    }
}

defaultproperties
{
    FireRate=0.5
}
