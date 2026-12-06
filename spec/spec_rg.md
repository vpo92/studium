#R1
Chaque prosopography génere un noeud PhysicalPerson dont la propriété "reference" correspond à l'attribut reference de l'objet de départ.

#R2
Le champs "identity.name.value" de la prosopography doit générer un noeud "Name" ayant comme valeur "identity.name.value" et ayant un lien avec le noeud PhysicalPersonn de type "mainName"

#R3
Le champs "identity.nameVariant.value[]" de la prosopography doit générer un noeud "Name" pour chaque valeur ayant comme valeur "identity.name.value" et ayant un lien le noeud PhysicalPersonn de type "named"