param(
    [string[]]$TypeName = @('GameManager'),
    [string]$AssemblyPath = 'D:\SteamLibrary\steamapps\common\Aotenjo\Aotenjo_Data\Managed\Assembly-CSharp.dll',
    [string]$MemberPattern = '.'
)
$ErrorActionPreference = 'Stop'
$assembly = [System.Reflection.Assembly]::LoadFrom($AssemblyPath)
$flags = [System.Reflection.BindingFlags]'Public,NonPublic,Instance,Static,DeclaredOnly'
foreach ($name in $TypeName) {
    $type = $assembly.GetType($name)
    if (!$type) { [Console]::WriteLine("$name missing"); continue }
    [Console]::WriteLine("=== " + $type.FullName)
    $type.GetFields($flags) | Where-Object Name -match $MemberPattern | ForEach-Object {
        [Console]::WriteLine("field " + $_.FieldType.Name + " " + $_.Name + " public=" + $_.IsPublic)
    }
    $type.GetProperties($flags) | Where-Object Name -match $MemberPattern | ForEach-Object {
        [Console]::WriteLine("prop " + $_.PropertyType.Name + " " + $_.Name + " public=" + ($_.GetGetMethod($true).IsPublic))
    }
    $type.GetMethods($flags) | Where-Object { !$_.IsSpecialName -and $_.Name -match $MemberPattern } | ForEach-Object {
        [Console]::WriteLine("method " + $_.ToString() + " public=" + $_.IsPublic)
    }
}

