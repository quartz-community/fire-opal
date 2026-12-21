*** Settings ***
Library    SeleniumLibrary
Documentation    Login tests

*** Variables ***
${URL}    https://example.com
@{USERS}    alice    bob

*** Test Cases ***
Valid Login
    [Tags]    smoke
    Open Browser    ${URL}    chrome
    Input Text    id:user    alice
    Should Be Equal    ${status}    OK
    # done
    Close Browser

*** Keywords ***
Login As
    [Arguments]    ${name}
    Log    Logging in ${name}
