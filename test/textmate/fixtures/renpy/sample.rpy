define e = Character("Eileen", color="#c8ffc8")

label start:
    scene bg room
    show eileen happy
    # first line
    e "Hello, world!"
    $ points = points + 1
    if points > 3:
        jump good_end
    return
